// Task controls: the components (docs/controls-spec.md §8). Presentational: every one is driven by
// props and reports through callbacks; none calls the core. Milestones M5.4 and M5.5 mount them
// (docs/controls-notes.md, "for mounting", lists the props and where each goes). Pure logic lives
// in src/controls.ts.
//
// Rules of §8.1 kept here:
//   - Model, Claude Code and provider text is a text node (`Plain`) or goes through `Revealed`
//     (`RevealedText`). It never stands inside one of the app's own sentences without a visible
//     frame (a ruled left edge, which no character of the text can close), and it is never wrapped
//     in quotation marks a hostile name could close. The agent process's own words that a core
//     message carries (`task.ctl.failed {detail}`) are taken out of the core's sentence
//     (`splitHostText`) and shown under the agent's label, never in the core's style.
//   - A control shows the core's record, never its own guess; while its change is in flight it
//     shows the requested value with a sweep and `aria-busy`, and it cannot be changed again.
//   - A disabled control stays focusable (`aria-disabled`) and says why: a lock glyph, a tooltip
//     and an `aria-describedby` text.
//   - No text literal: every string is a catalog key (src/i18n).
//   - Class names start with a prefix of their own: a name styles.css already uses (`.meter`,
//     `.wire`) would restyle the component wherever both are loaded.
import {
  BookmarkPlus, Bot, Brain, ChartGantt, Check, ChevronDown, ChevronRight, CircleDollarSign, Cog, EyeOff, FileDiff, FilePen, FileText, FolderOpen, Gauge, Globe, Inbox, Info,
  ListChecks, ListTodo, Lock, MessageCircleQuestion, Minus, Pause, Pencil, Plus, Quote, RotateCcw, ScanSearch, Search, Send, ShieldCheck, ShieldPlus, SlidersHorizontal, Sparkles, Square,
  SquareSlash, SquareTerminal, TriangleAlert, Waypoints, Wrench, X, Zap, type LucideIcon,
} from 'lucide-react';
import {
  createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
  type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject,
} from 'react';
import { reveal, type ActionClass } from '../api';
import {
  AGENTS_RULE, agentLabel, answerable, answerPayload, capReason, clipText, contextText, contextTone, decisionLook, effortChoices, effortFit, effortFitTip, effortLabel, effortName, effortRank,
  EFFORTS, emptyPick, escAsksFirst, escInterrupts, failedKey, fastView, filterPick, fitEffort, HOST_WORDS, isEffort, liveCommands, meterBasis, meterFigure, meterLine, meterTags, pickFocus,
  pickOption, pickOther, PRICE_RULE, resetTime, resolveEffort, runtimeMeterTip, TOKEN_CAP_RULE, toolLabel, trayRows, trayWake, USD, WINDOW_RULE, wireFromForm, wireToForm, agentStateKey, agentStateTone, WORKFLOW_KIND,
  type ActionLike, type AgentAct, type AgentRef, type AnswerReq, type ContextInfo, type Controls, type ControlState, type Effort, type EffortChoice, type EffortWhy, type EscFocus,
  type MeterCost, type MeterSnapshot, type ModelCaps, type NetModelEvent, type PreviewLine, type QPick, type QuestionView, type RoleControls, type SubtaskRow, type UsageCaps,
  type Thinking, type WireOpts, type WorkflowMeta,
} from '../controls';
import '../controls.css';
import { codeOf, parseCoreText, splitHostText } from '../i18n/core';
import { useI18n } from '../i18n/react';
import type { CoreText, Txt, UiKey } from '../i18n/types';
import { own } from '../own';
import { hasKey, programLabel, regLabel, START_ONLY_KEYS, TODAY_CONTROLS, UNNAMED_RUNTIME, type CapsView } from '../runtimes';
import { follow, HoldTip, Tip } from '../tip';
import { composing, Fold, Kbd, NumField, Revealed, Switch } from '../ui';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

// ================================================================ shared pieces

/** Model, Claude Code or provider text, inline: a text node, with hidden and direction characters
 *  made visible and marked. */
export function Plain({ text, className }: { text: string; className?: string }) {
  const { t } = useI18n();
  const [shown, hidden] = reveal(text);
  return <span className={cx(className, hidden && 'hid')} title={hidden ? t('common.hidden_chars.tip') : undefined}>{shown}</span>;
}

/** Model, Claude Code or provider text as a block: `Revealed` from src/ui.tsx, as it is. Its own
 *  warning line is a Chinese literal until step 6 converts ui.tsx; this draws the catalog's line
 *  (`common.hidden_chars.tip`) in its place, so the warning reads in the language shown. */
export function RevealedText({ text, className }: { text: string; className?: string }) {
  const { t } = useI18n();
  const hidden = reveal(text)[1];
  return (
    <div className="ctl-revealed">
      {hidden && <div className="ctl-hidwarn">{t('common.hidden_chars.tip')}</div>}
      <Revealed text={text} className={className} />
    </div>
  );
}

/** The registry id of the runtime a task runs on (runtime-spec §8.5, §10.1 item 11): the task view provides its
 *  task's, so the program's own words are labelled with its name; elsewhere (a gallery) the runtime of a task that
 *  names none. */
export const TaskRuntime = createContext<string>(UNNAMED_RUNTIME);
/** The name of the program a task runs on, where its own words or its version are meant (`programLabel`: Claude
 *  Code's is 「Claude Code」, Q4 b), as text. */
export function useProgramName(): string {
  const { t } = useI18n();
  const l = programLabel(useContext(TaskRuntime));
  return 'k' in l ? (t as (k: string) => string)(l.k) : reveal(l.data)[0];
}

/** The agent process's own words beside a core sentence: its label (the program's name), a ruled edge, plain text. */
function HostLine({ text }: { text: string }) {
  const { t } = useI18n();
  const program = useProgramName();
  return (
    <span className="ctl-hostline">
      <span className="ctl-hostline-k">{t('task.runtime_notice.label', { runtime: program })}</span>
      <Plain className="ctl-hostline-v" text={text} />
    </span>
  );
}

/** A core text in two parts: the core's sentence, and the agent process's words it carried, if any
 *  (`splitHostText`). A code that carries host text but came without any keeps no dangling colon. A
 *  change the agent process could not apply (`task.ctl.failed`) is named by the change it was (`op`,
 *  `failedKey`): "the model switch did not take effect" (QA F14). */
function useCoreParts() {
  const { msg, t } = useI18n();
  return (m: CoreText | null | undefined, op: string | null = null): { core: string; host: string | null } => {
    const s = splitHostText(m);
    const named = codeOf(m) === 'task.ctl.failed' ? failedKey(op) : null;
    if (named) return { core: t(named), host: s.host };
    const core = msg(s.msg as CoreText).trimEnd();
    return { core: s.msg !== m && s.host == null ? core.replace(/[:：]$/u, '') : core, host: s.host };
  };
}

/** Development only: the gallery names a tooltip to hold it open for a picture (src/tip.tsx). */
export { HoldTip };

/** A popover over the composer: opens upward at its control's left edge; closes on Escape (focus
 *  goes back to the control), on a click outside and when the focus leaves it. Opened from the
 *  keyboard, it puts the focus on what is chosen now (`pickFocus`: the selectors one by one, in
 *  their order), never on the first item of the list. */
function usePopover(open: boolean, close: () => void) {
  const anchor = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const byUser = useRef(false);
  useLayoutEffect(() => {
    if (open && anchor.current && pop.current) return follow(anchor.current, pop.current, 'start');
  }, [open]);
  useEffect(() => {
    if (!open) return;
    if (byUser.current) {
      byUser.current = false;
      const root = pop.current;
      if (root) pickFocus((sel) => root.querySelector<HTMLElement>(sel))?.focus({ preventScroll: true });
    }
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !anchor.current?.contains(t)) close();
    };
    // a control inside that went away (the revoke button) leaves the focus nowhere: Esc still closes
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229 && document.activeElement === document.body) { e.preventDefault(); close(); anchor.current?.focus({ preventScroll: true }); }
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', esc); };
  }, [open, close]);
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (composing(e)) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); anchor.current?.focus({ preventScroll: true }); }
  };
  // Tab out of the popover closes it; a click on its own padding moves the focus nowhere and does not
  const onBlur = (e: ReactFocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (to && !pop.current?.contains(to) && !anchor.current?.contains(to)) close();
  };
  return { anchor, pop, byUser, onKeyDown, onBlur };
}

// ================================================================ effort

/** Five thin bars: filled up to the level, all hollow for "default", a notch at the role's cap
 *  and stumps above it. Decorative: the control that holds it carries the words. */
export function EffortBars({ level, cap = null }: { level: Effort | null; cap?: Effort | null }) {
  const n = level ? effortRank(level) : 0;
  const c = cap ? effortRank(cap) : 5;
  return (
    <span className={cx('ebars', !level && 'hollow')} aria-hidden="true">
      {EFFORTS.map((e, i) => (
        <span key={e} className="ebars-slot">
          <i className={cx(i < n && 'on', i >= c && 'over')} />
          {i + 1 === c && c < 5 && <b className="ebars-notch" />}
        </span>
      ))}
    </span>
  );
}

/** The header's read-only effort of a stage task (`task.meta.effort`). */
export function EffortMeta({ level, cap = null }: { level: Effort | null; cap?: Effort | null }) {
  const { t } = useI18n();
  return <span className="effort-meta"><EffortBars level={level} cap={cap} />{t('task.meta.effort', { level: effortName(level) })}</span>;
}

export type EffortRailProps = {
  value: Effort | null;
  onChange: (e: Effort | null) => void;
  caps: ModelCaps | null;
  /** The composer: the level the task will run at, when it is not `value` (`effortFit`). The rail
   *  shows it as the one chosen, and `adjusted` says why under it; `value` stays the user's choice. */
  runs?: Effort | null;
  adjusted?: string | null;
  /** The role's cap, and the role's saved name for the sentence that explains it. Without the
   *  name the reason is the core's own sentence, which names no role. */
  maxEffort?: Effort | null;
  roleName?: string | null;
  /** The role's default, named under the rail. */
  roleDefault?: Effort | null;
  /** A running task: the levels its session reported; others are marked and can still be chosen. */
  sessionEfforts?: readonly Effort[] | null;
  /** Why nothing can be chosen (a locked task, a change in flight): shown with a lock, and every stop is off. */
  lockedWhy?: string | null;
  /** The value in flight: its stop shows a sweep. */
  busyTo?: Effort | 'default' | null;
  /** The composer only (thinking is fixed at start): shown when the model offers more than one choice. */
  thinking?: { value: Thinking; onChange: (t: Thinking) => void } | null;
  /** The settings' two rails: no hints, and the left pill reads this instead of "default". */
  compact?: boolean;
  noneLabel?: string;
  /** The group's name for a screen reader (default: `ctl.effort.label`). */
  label?: string;
  /** The levels the task's runtime takes (runtime-spec §2.4: `effort.levels` ∩ the model's): a level the model has and
   *  the runtime does not is off, and says so by the runtime's name (`runtimeName`). Absent: every level. */
  runtimeLevels?: readonly Effort[] | null;
  runtimeName?: string;
  /** The runtime's thinking is one knob with effort (pi, §2.4, §8.2): its lowest level, 「关闭思考」, stands before the
   *  levels. `off`: thinking is off, and no level is chosen; `onOff`: chooses it (a level, or "default", turns thinking
   *  on again through `onChange`). Without `onOff` it cannot be chosen now, and `why` says why. */
  coupled?: { off: boolean; onOff?: () => void; why?: string | null } | null;
};
/** Where a stop of the rail is: "default", the one knob's 「关闭思考」, or a level. */
type Stop = Effort | null | 'off';

/** The effort rail: a "default" pill and five stops. `role="radiogroup"`; ←/→ move between the
 *  stops that can be chosen, Home is the default, End the highest stop, Enter or Space picks the
 *  focused stop, 1 to 5 pick a level and 0 the default. The line under the rail says what the
 *  stop under the pointer or with the focus means when it is marked; each stop also carries its
 *  reason as its `aria-describedby` text. */
export function EffortRail(p: EffortRailProps) {
  const { t, tx, msg } = useI18n();
  const uid = useId();
  const root = useRef<HTMLDivElement>(null);
  const [peek, setPeek] = useState<Effort | null>(null);
  // roving focus: the stop with the focus is the rail's one tab stop, so Tab leaves the rail from wherever the arrows went
  const [rove, setRove] = useState<string | null>(null);
  // the one knob at 「关闭思考」: no level is chosen, and "default" is not either
  const thinkingOff = !!p.coupled?.off;
  // what the rail shows as chosen: the level the task runs at; the user's own choice, when it differs, is marked
  const shown = p.runs !== undefined ? p.runs : p.value;
  const asked = !thinkingOff && shown !== p.value ? p.value : null;
  const isOn = (s: Stop) => (s === 'off' ? thinkingOff : !thinkingOff && shown === s);
  const tabStop = rove ?? (thinkingOff ? 'off' : shown ?? 'default');
  const choices = effortChoices(p.caps, p.maxEffort ?? null, p.sessionEfforts, p.runtimeLevels);
  const off = !!p.lockedWhy || choices.every((c) => !c.offered);
  const usable = choices.filter((c) => c.offered && !off).map((c) => c.level);
  // 「关闭思考」 can be chosen where the knob lets it now
  const offCan = !!p.coupled?.onOff && !off;
  const sel = !thinkingOff && shown ? effortRank(shown) - 1 : -1;
  const capAt = p.maxEffort ? effortRank(p.maxEffort) : 5;
  // what "default" turns into: the role's default, else the model's own (when the table knows it),
  // each held to the role's cap and to the levels the model and the runtime have (§4.2). A dashed ring on that stop.
  const levels = p.caps ? p.caps.efforts.filter((l) => !p.runtimeLevels || p.runtimeLevels.includes(l)) : [];
  const ghost = p.value !== null || thinkingOff || off || !p.caps ? null
    : p.roleDefault ? resolveEffort(null, p.roleDefault, p.maxEffort ?? null, levels)
    : p.caps.default_effort ? fitEffort(p.caps.default_effort, p.maxEffort ?? null, levels) : null;
  // a level or "default" while thinking is off turns it on again, also the level kept from before
  const pick = (e: Stop) => {
    if (e === 'off') { if (offCan && !thinkingOff) p.coupled!.onOff!(); return; }
    if (!off && (e === null || usable.includes(e)) && (e !== p.value || thinkingOff)) p.onChange(e);
  };
  const focusStop = (e: Stop) => root.current?.querySelector<HTMLElement>(`[data-stop="${e ?? 'default'}"]`)?.focus();
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (composing(e) || e.altKey || e.ctrlKey || e.metaKey) return;
    const order: Stop[] = [null, ...(offCan ? ['off' as const] : []), ...usable];
    const at = (document.activeElement as HTMLElement | null)?.dataset.stop;
    const i = Math.max(0, order.findIndex((x) => (x ?? 'default') === at));
    let to: Stop | undefined;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') to = order[Math.min(order.length - 1, i + 1)];
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') to = order[Math.max(0, i - 1)];
    else if (e.key === 'Home') to = null;
    else if (e.key === 'End') to = order[order.length - 1];
    else if (/^[0-5]$/.test(e.key)) {
      const want = e.key === '0' ? null : EFFORTS[Number(e.key) - 1];
      e.preventDefault();
      if (want === null || usable.includes(want)) { pick(want); focusStop(want); }
      return;
    } else return;
    e.preventDefault();
    focusStop(to ?? null);
  };

  // the role's cap, by the role's name; without a name, the core's sentence that names none
  const roleCap = () => { const r = capReason(p.roleName, p.maxEffort ?? 'max'); return 'k' in r ? tx(r) : msg(r); };
  // a reason in the language shown: the role's cap and a level the runtime lacks name who decides
  const reason = (why: EffortWhy): string => (why === 'ctl.effort.above_role.tip' ? roleCap() : why === 'ctl.effort.runtime.tip' ? t(why, { runtime: p.runtimeName ?? '' }) : t(why));
  const whyOf = (c: EffortChoice): string | null => (p.lockedWhy ? p.lockedWhy : c.why ? reason(c.why) : null);
  const offWhy = p.lockedWhy ?? (p.coupled && !p.coupled.onOff ? p.coupled.why ?? null : null);
  // reasons that hold for the whole rail are always shown
  const railWhy = p.lockedWhy ? null : !p.caps ? t('ctl.caps.loading.tip') : !p.caps.efforts.length ? t('ctl.effort.unsent.tip') : null;
  const capped = !p.lockedWhy && choices.some((c) => c.why === 'ctl.effort.above_role.tip');
  // one stop's reason (a level this model, service or runtime lacks, or that the session did not report)
  const peeked = peek ? choices.find((c) => c.level === peek) : undefined;
  const caption = !railWhy && !p.lockedWhy && peeked?.why && peeked.why !== 'ctl.effort.above_role.tip' ? reason(peeked.why) : null;
  const peekOn = (e: Effort) => ({ onPointerEnter: () => setPeek(e), onPointerLeave: () => setPeek(null), onFocus: () => { setPeek(e); setRove(e); }, onBlur: () => setPeek(null) });

  return (
    <div className={cx('erail-box', p.compact && 'compact')}>
      <div
        ref={root} className={cx('erail', off && 'off')} role="radiogroup" aria-label={p.label ?? t('ctl.effort.label')}
        aria-describedby={`${uid}-n`} aria-disabled={off || undefined} onKeyDown={onKeyDown}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setRove(null); }}
      >
        <button
          type="button" role="radio" aria-checked={isOn(null)} data-stop="default" tabIndex={tabStop === 'default' ? 0 : -1}
          className={cx('erail-default', isOn(null) && 'on', p.busyTo === 'default' && 'busy')} aria-disabled={off || undefined} aria-busy={p.busyTo === 'default' || undefined}
          onClick={() => pick(null)} onFocus={() => setRove('default')}
        >{p.noneLabel ?? t('ctl.effort.default')}</button>
        {/* the one knob's lowest level (pi): thinking off, before the levels; it says why when it cannot be chosen now */}
        {p.coupled && (
          <button
            type="button" role="radio" aria-checked={thinkingOff} data-stop="off" tabIndex={tabStop === 'off' ? 0 : -1}
            className={cx('erail-default erail-off', thinkingOff && 'on')} aria-disabled={(!offCan && !thinkingOff) || undefined}
            aria-describedby={offWhy && !thinkingOff ? `${uid}-w-off` : undefined} onClick={() => pick('off')} onFocus={() => setRove('off')}
          >{!offCan && !thinkingOff && <Lock size={11} aria-hidden="true" style={{ marginInlineEnd: 4, verticalAlign: -1 }} />}{t('ctl.effort.off')}</button>
        )}
        <div className="erail-track">
          <span className="erail-line" />
          {sel >= 0 && <span className="erail-fill" style={{ width: `${10 + sel * 20}%` }} />}
          {capAt < 5 && <span className="erail-hatch" style={{ left: `${10 + (capAt - 1) * 20}%` }} />}
          {choices.map((c, i) => {
            const locked = c.why === 'ctl.effort.above_role.tip' && !p.lockedWhy;
            const can = c.offered && !off;
            const why = whyOf(c);
            return (
              <button
                key={c.level} type="button" role="radio" aria-checked={isOn(c.level)} data-stop={c.level} tabIndex={tabStop === c.level ? 0 : -1}
                aria-disabled={!can || undefined} aria-busy={p.busyTo === c.level || undefined} aria-describedby={why ? `${uid}-w-${c.level}` : undefined}
                className={cx('erail-stop', isOn(c.level) && 'on', i < sel && 'passed', locked && 'locked', !c.offered && !locked && 'dim', c.offered && c.why && 'soft', ghost === c.level && 'ghost', asked === c.level && 'asked', p.busyTo === c.level && 'busy')}
                onClick={() => pick(c.level)} {...peekOn(c.level)}
              >
                <span className="erail-dot">{locked && <Lock size={10} strokeWidth={2.4} aria-hidden="true" />}</span>
                <span className="erail-name">{t(`effort.${c.level}.name`)}</span>
              </button>
            );
          })}
        </div>
      </div>
      {/* each stop's reason, for its aria-describedby: outside the buttons, so it is not part of their names */}
      <div hidden>
        {choices.map((c) => { const why = whyOf(c); return why ? <span key={c.level} id={`${uid}-w-${c.level}`}>{why}</span> : null; })}
        {offWhy && !thinkingOff && <span id={`${uid}-w-off`}>{offWhy}</span>}
      </div>
      <div className="erail-notes" id={`${uid}-n`}>
        {p.lockedWhy && <p className="erail-why"><Lock size={12} aria-hidden="true" />{p.lockedWhy}</p>}
        {railWhy && <p className="erail-why"><Info size={12} aria-hidden="true" />{railWhy}</p>}
        {!p.compact && !p.lockedWhy && !railWhy && (
          <p className={cx('erail-caption', caption && 'peek')}>{caption ? <><Info size={12} aria-hidden="true" />{caption}</> : t('ctl.effort.hint')}</p>
        )}
        {!p.compact && p.roleDefault && <p>{t('ctl.effort.role_default', { level: effortName(p.roleDefault) })}</p>}
        {/* the choice the task will not run at: what it becomes and why (it says the role's cap when that is the reason) */}
        {p.adjusted
          ? <p className="erail-why adjusted"><Info size={12} aria-hidden="true" />{p.adjusted}</p>
          : capped && <p className="erail-why"><Lock size={12} aria-hidden="true" />{roleCap()}</p>}
      </div>
      {p.thinking && p.caps && p.caps.thinking.length > 1 && <ThinkingRow value={p.thinking.value} onChange={p.thinking.onChange} />}
    </div>
  );
}

/** §8.2 item 1: the thinking choice, under the rail, when the service offers it. ←/→ switch. */
function ThinkingRow({ value, onChange }: { value: Thinking; onChange: (t: Thinking) => void }) {
  const { t } = useI18n();
  const uid = useId();
  const group = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (composing(e) || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const to: Thinking = value === 'adaptive' ? 'off' : 'adaptive';
    onChange(to);
    group.current?.querySelector<HTMLElement>(`[data-th="${to}"]`)?.focus();
  };
  return (
    <div className="think-row">
      <span className="think-row-label" id={`${uid}-l`}>{t('ctl.thinking.label')}</span>
      <div ref={group} className="seg" role="radiogroup" aria-labelledby={`${uid}-l`} aria-describedby={`${uid}-h`} onKeyDown={onKeyDown}>
        {(['adaptive', 'off'] as const).map((v) => (
          <button key={v} type="button" role="radio" data-th={v} aria-checked={value === v} tabIndex={value === v ? 0 : -1} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
            {t(`ctl.thinking.${v}.tab`)}
          </button>
        ))}
      </div>
      <span className="think-row-hint" id={`${uid}-h`}>{t('ctl.thinking.off.hint')}</span>
    </div>
  );
}

// ================================================================ composer (§8.2)

type ChipProps = {
  icon: ReactNode; children?: ReactNode; className?: string; onClick?: () => void;
  /** Why it cannot be used: the chip stays focusable and says so. */
  why?: string | null;
  tip?: string | null;
  tipName?: string;
  pressed?: boolean; expanded?: boolean; label?: string;
};
/** A composer option with the look of `Chip` (src/ui.tsx) and the states `Chip` has no props for:
 *  pressed, expanded, and disabled with a reason that a keyboard can reach. */
function CapChip({ icon, children, className, onClick, why, tip, tipName, pressed, expanded, label }: ChipProps) {
  const lines = why ? [why] : tip ? [tip] : [];
  return (
    <Tip lines={lines} side="down" tone={why ? 'lock' : null} name={tipName}>
      {(describedBy) => (
        <button
          type="button" className={cx('capchip', className, why && 'locked')} aria-disabled={why ? true : undefined} aria-pressed={pressed} aria-expanded={expanded}
          aria-label={label} aria-describedby={describedBy} onClick={() => { if (!why) onClick?.(); }}
        >
          {why ? <Lock size={13} aria-hidden="true" /> : icon}
          {children != null && <span>{children}</span>}
        </button>
      )}
    </Tip>
  );
}

/** §8.2 item 1: the effort chip of the composer. Opens the panel that holds `EffortRail`. It shows the
 *  level the task will run at (`effortFit`): a level the role, the model, the service or the runtime does
 *  not take reads as what it becomes, with a mark, and the tooltip says what was chosen and why (QA F4).
 *  On a runtime whose thinking is one knob with effort (pi), the knob at its lowest level reads
 *  「关闭思考」 (runtime-spec §8.2): the chip never says one thing while the runtime is sent another. */
export function EffortChip({ effort, caps, maxEffort = null, roleName = '', active, onClick, loading, runtimeLevels, runtimeName = '', thinkingOff = false }: {
  effort: Effort | null; caps: ModelCaps | null; maxEffort?: Effort | null;
  /** The role's saved name, for the reason a level above its cap is lowered. */
  roleName?: string;
  active: boolean; onClick: () => void;
  /** The model's capabilities are being read, or could not be: the chip is off and says so. */
  loading?: boolean;
  /** The levels the runtime takes, and its name for a level it does not (runtime-spec §2.4). */
  runtimeLevels?: readonly Effort[] | null; runtimeName?: string;
  /** The runtime's one knob is at 「关闭思考」. */
  thinkingOff?: boolean;
}) {
  const { t, tx } = useI18n();
  const fit = effortFit(effort, maxEffort, caps, runtimeLevels);
  const adjusted = !thinkingOff && effort && fit.why ? tx(effortFitTip(effort, { runs: fit.runs, why: fit.why }, roleName, runtimeName)) : null;
  return (
    <CapChip
      icon={<EffortBars level={thinkingOff ? null : fit.runs} cap={maxEffort} />} className={cx('effortchip', active && 'active', adjusted && 'adjusted')} expanded={active} onClick={onClick}
      why={loading ? t('ctl.caps.loading.tip') : null} tip={adjusted} tipName="effort-chip"
    >
      {thinkingOff ? t('ctl.effort.off') : tx(effortLabel(fit.runs, caps, null))}
      {adjusted && <Info className="effortchip-adj" size={12} aria-hidden="true" />}
    </CapChip>
  );
}

/** §8.2 item 2: the ultracode chip. `why`: the first reason it cannot be chosen (`ultracodeWhy`).
 *  The composer clears its own "on" when a reason appears (a chip that is locked cannot be switched off). */
export function UltracodeChip({ on, onChange, why, loading }: { on: boolean; onChange: (on: boolean) => void; why?: Txt | null; loading?: boolean }) {
  const { t, tx } = useI18n();
  const reason = loading ? t('ctl.caps.loading.tip') : why ? tx(why) : null;
  return (
    <CapChip
      icon={<Waypoints size={14} aria-hidden="true" />} className={cx(on && !reason && 'ultra')} pressed={on && !reason} onClick={() => onChange(!on)}
      why={reason} tip={on ? null : t('ctl.ultracode.start_only.tip')} tipName="ultracode-chip"
    >{t('ctl.ultracode.chip')}</CapChip>
  );
}
/** The one line under the capbar while ultracode is on. */
export function UltracodeHint({ agents }: { agents: number }) {
  const { t } = useI18n();
  return <div className="ultra-hint"><Waypoints size={12} aria-hidden="true" /><span>{t('ctl.ultracode.on.hint', { n: agents })}</span></div>;
}

/** §8.2 item 3: the fast-mode row of the limits panel. `why`: one of the three core messages (`fastWhy`). */
export function FastRow({ on, onChange, factor, why, loading }: { on: boolean; onChange: (on: boolean) => void; factor: number | null; why?: CoreText | null; loading?: boolean }) {
  const { t, msg } = useI18n();
  const id = useId();
  const reason = loading ? t('ctl.caps.loading.tip') : why ? msg(why) : null;
  return (
    <button
      type="button" role="switch" aria-checked={on && !reason} aria-disabled={reason ? true : undefined} aria-labelledby={`${id}-l`} aria-describedby={`${id}-d`}
      className={cx('fastrow', on && !reason && 'on', reason && 'off')} onClick={() => { if (!reason) onChange(!on); }}
    >
      <span className="fastrow-ic"><Zap size={14} aria-hidden="true" />{reason && <span className="fastrow-lock"><Lock size={9} strokeWidth={2.6} aria-hidden="true" /></span>}</span>
      <span className="fastrow-text">
        <b id={`${id}-l`}>{t('ctl.fast.label')}</b>
        <span id={`${id}-d`}>{reason ? <><Lock size={11} aria-hidden="true" />{reason}</> : factor != null ? t('ctl.fast.hint', { factor }) : t('ctl.fast.hint.plain')}</span>
      </span>
      {!reason && <span className={cx('switch', on && 'on')} aria-hidden="true"><span /></span>}
    </button>
  );
}
/** The lit mark on the model chip while fast mode is on. */
export function FastBadge() {
  return <Zap className="fast-badge" size={12} aria-hidden="true" />;
}

/** A number box with the value read at a glance inside its right edge ("200万", "2M"): the box
 *  itself keeps plain digits, which is what NumField reads back. */
function NumWithEcho({ value, onChange, rule, optional, echo, label }: {
  value: number | null; onChange: (v: number | null) => void; rule: typeof TOKEN_CAP_RULE | typeof WINDOW_RULE; optional?: boolean; echo: string | null; label?: string;
}) {
  return (
    <span className="ctl-num">
      <NumField className="ctl-num-in" rule={rule} optional={optional} value={value} onChange={onChange} aria-label={label} />
      {echo && <span className="ctl-num-echo" aria-hidden="true">{echo}</span>}
    </span>
  );
}

/** §8.2 item 4: the token limit, a field of the limits panel's row in the place of the USD field
 *  (a `<label>` for `.cp-row`). The value read at a glance sits inside the box's right edge. */
export function TokenLimitField({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const { t, fmt } = useI18n();
  return (
    <label className="tokenlimit">
      <span>{t('home.limits.tokens.label')}</span>
      <NumWithEcho rule={TOKEN_CAP_RULE} value={value} onChange={(v) => onChange(v ?? value)} echo={fmt.compact(value)} />
    </label>
  );
}
/** Under the limits row while the task will be capped in tokens: why, and how to cap it in dollars. */
export function TokenLimitHint() {
  const { t } = useI18n();
  return <p className="tokenlimit-hint">{t('home.limits.tokens.hint')}</p>;
}

/** §8.2 item 6: under the textarea while the text would be a command or a mention in Claude Code. */
export function PlainTextHint() {
  const { t } = useI18n();
  return <p className="plain-hint">{t('compose.plain_text.hint')}</p>;
}

const PREVIEW_ICON: Record<PreviewLine['id'], LucideIcon> = {
  spend: CircleDollarSign, effort: SlidersHorizontal, ultracode: Waypoints, fast: Zap, commands: SquareSlash,
};
/** §8.2 item 5: the preview's lines of this step (`previewLines`), drawn as the composer's other
 *  lines are (`.cap`): the "can" ones with `tone` ok, the "cannot" one with `tone` block. */
export function PreviewCapLines({ lines, tone = 'ok' }: { lines: readonly PreviewLine[]; tone?: 'ok' | 'block' }) {
  const { tx } = useI18n();
  return (
    <>
      {lines.map((l) => {
        const Icon = l.id === 'spend' && l.text.k === 'home.preview.spend_tokens' ? Gauge : PREVIEW_ICON[l.id];
        return <div key={l.id} className={`cap ${tone}`}><span className="cap-ic"><Icon size={15} aria-hidden="true" /></span><span>{tx(l.text)}</span></div>;
      })}
    </>
  );
}

// ================================================================ the dock (§8.3 item 1)

export type DockPanel = 'effort' | 'ultracode' | 'model';
export type DockProps = {
  /** The core's record. The dock renders this and nothing of its own. */
  controls: ControlState;
  /** The capabilities of the task's current model. */
  caps: ModelCaps | null;
  /** The model popover says that subagents keep the model the task started with (src/controls.ts `subagentsKeepModel`). */
  subagentsKeep: boolean;
  /** The role's saved name (pass it whenever the role has a cap) and its default effort
   *  (`Manifest.controls.default_effort`). */
  roleName?: string | null;
  roleDefault?: Effort | null;
  /** The provider's models, for the model popover. */
  models: readonly string[];
  /** A model id as the app names it (first-party models have short names). Default: the id. */
  modelName?: (id: string) => string;
  context?: ContextInfo | null;
  /** What just failed (`Controls.failed`) and the operation it belonged to: that control shows it until the next change. */
  failed?: { op: string | null; msg: CoreText } | null;
  /** Present while the task is live and its last conversation item is not a finished turn. */
  interrupt?: { agents: number; hotkey?: boolean; inputRef?: RefObject<HTMLTextAreaElement | null>; /** Development only: show the first Esc's question. */ armed?: boolean } | null;
  /** The send button, which moves into this row. */
  send?: ReactNode;
  /** Which controls the task's runtime offers (runtime-spec §2.4, §10.1 item 10; src/runtimes.ts `capsView`): one it
   *  does not offer is not shown, and the model stays named with its switch off and the core's reason. On a runtime
   *  whose thinking is one knob with effort (pi), the effort control is that knob. Default: today's controls. */
  view?: CapsView;
  /** The runtime's name, for the reasons that name it. */
  runtimeName?: string;
  /** Which popover is open, when the caller decides (the mock's `ctl=` hook); otherwise the dock does. */
  open?: DockPanel | null;
  onOpen?: (p: DockPanel | null) => void;
  onEffort: (e: Effort | null) => void;
  onFast: (on: boolean) => void;
  onUltracode: (on: boolean) => void;
  onRevokeWorkflows: () => void;
  onModel: (id: string) => void;
  onRefreshContext: () => void;
  onInterrupt: () => void;
};

/** Row two of the task composer. Left: effort, fast mode, ultracode, model. Right: the context
 *  ring, interrupt, send. It never wraps: under 600 px of composer the controls shorten in a
 *  fixed order (controls.css), each keeping its name for a screen reader and its tooltip. */
export function ControlDock(p: DockProps) {
  const { t, tx, msg } = useI18n();
  const parts = useCoreParts();
  const uid = useId();
  const c = p.controls;
  const [own, setOwn] = useState<DockPanel | null>(null);
  const open = p.open !== undefined ? p.open : own;
  const { onOpen } = p;
  const setOpen = useCallback((v: DockPanel | null) => { setOwn(v); onOpen?.(v); }, [onOpen]);
  const close = useCallback(() => setOpen(null), [setOpen]);
  const effortPop = usePopover(open === 'effort', close);
  const ultraPop = usePopover(open === 'ultracode', close);
  const modelPop = usePopover(open === 'model', close);
  const name = p.modelName ?? ((id: string) => id);

  const locked = c.locked ? msg(c.locked) : null;
  const busy = c.busy;
  // one change at a time: the core refuses a second one as busy, the one in flight included
  const busyWhy = busy ? msg({ code: 'task.ctl.busy', args: { op: busy.op } }) : null;
  // why a control cannot be used now: the lock, or another control's change still in flight
  const waits = (op: string) => locked ?? (busy && busy.op !== op ? busyWhy : null);
  const failure = (op: string) => (p.failed && p.failed.op === op ? parts(p.failed.msg, op) : null);
  /** A control's tooltip: why it cannot be used; else what failed (the core's sentence, then the
   *  agent's own words under their label); then its state; and "no answer yet" while that is so. */
  const tipLines = (op: string, why: string | null, state: ReactNode[]): ReactNode[] => {
    const f = why ? null : failure(op);
    return [
      ...(why ? [why] : []),
      ...(f ? [f.core, ...(f.host ? [<HostLine key="host" text={f.host} />] : [])] : []),
      ...state,
      ...(busy && busy.op === op && busy.late ? [t('ctl.busy.late.tip')] : []),
    ];
  };
  const tone = (why: string | null, op: string) => (why ? 'lock' as const : failure(op) ? 'block' as const : null);
  const toggle = (panel: DockPanel, pop: { byUser: { current: boolean } }) => { pop.byUser.current = true; setOpen(open === panel ? null : panel); };
  // what the task's runtime offers (§2.4): a control it lacks is not drawn
  const v = p.view ?? TODAY_CONTROLS;
  const notOffered = (op: string) => msg({ code: 'task.ctl.not_offered', args: { op, runtime: p.runtimeName ?? '' } });
  // the one knob (pi) at 「关闭思考」: it was set when the task started, and stays (no level is sent with it)
  const thinkingOff = v.effortOff && c.thinking === 'off';
  const offStart = t('ctl.effort.off.start_only');
  // a control the runtime takes only before the task's first prompt (§2.4, C6: OpenCode's effort) is set by the start: the
  // core refuses a change once the task runs, so the dock holds it and says why
  const startOnly = (op: keyof typeof START_ONLY_KEYS) => (v.startOnly.includes(op) ? t(START_ONLY_KEYS[op], { runtime: p.runtimeName ?? '' }) : null);

  // effort: the record, or the value in flight
  const busyEffort = busy?.op === 'effort' ? (isEffort(busy.to) ? busy.to : null) : undefined;
  const effortShown = thinkingOff ? null : busyEffort !== undefined ? busyEffort : c.effort;
  const effortText = thinkingOff ? t('ctl.effort.off') : busyEffort !== undefined ? tx(effortName(busyEffort)) : tx(effortLabel(c.effort, p.caps, c.seen_effort));
  const seenEffort = !thinkingOff && c.seen_effort && c.seen_effort !== c.effort ? c.seen_effort : null;
  const effortWhy = waits('effort') ?? (thinkingOff ? offStart : null) ?? startOnly('effort');
  const effortLines = tipLines('effort', effortWhy, [t('task.meta.effort', { level: effortText }), ...(seenEffort ? [t('ctl.effort.seen.tip', { level: effortName(seenEffort) })] : [])]);

  // fast mode: switching it off needs no permission, so only "on" can be refused; a refusal wears a lock
  const fv = fastView(c);
  const fastBusy = busy?.op === 'fast';
  const fastOn = fastBusy ? busy.to === 'on' : fv.on;
  const fastWait = waits('fast') ?? startOnly('fast');
  const fastRefused = !fastBusy && fv.refused;
  const fastState = tx(fastBusy ? { k: busy.to === 'on' ? 'ctl.fast.state.on' : 'ctl.fast.state.off' } : fv.state);
  const fastWhy = fastWait ?? (fastRefused && fv.why ? msg(fv.why) : null);
  // still on while it may not be (after a model switch, until the core turns it off): the state first, then why
  const fastLines = tipLines('fast', fastWhy, [fastState, ...(!fastWhy && fv.why ? [msg(fv.why)] : [])]);

  // ultracode
  const ultraBusy = busy?.op === 'ultracode';
  const ultraOn = ultraBusy ? busy.to === 'on' : c.ultracode;
  const ultraWhy = waits('ultracode');
  // while workflows are allowed for the task (「本任务内都允许」) the control says so, with a check on its corner (QA F13)
  const ultraLines = tipLines('ultracode', ultraWhy, [
    t(ultraOn ? 'ctl.ultracode.state.on' : 'ctl.ultracode.state.off'), ultraOn ? t('ctl.ultracode.on.hint', { n: c.max_agents }) : t('ctl.ultracode.start_only.tip'),
    ...(c.workflows_ok ? [t('ctl.workflows.allowed')] : []),
  ]);
  // the switch in the popover: off while the task is locked or any change is in flight (its own shows the value it is going to)
  const ultraSwitchWhy = locked ?? (busy && !ultraBusy ? busyWhy : null);
  const ultraSwitchOff = !!ultraSwitchWhy || ultraBusy;

  // model: named whatever the runtime offers; its switch only where the runtime switches models mid-task
  const modelBusy = busy?.op === 'model';
  const modelId = modelBusy ? busy.to : c.model;
  const modelFull = name(modelId);
  const seenModel = c.seen_model && c.seen_model !== c.model ? c.seen_model : null;
  const modelWhy = waits('model') ?? (v.modelSwitch ? null : notOffered('model'));
  const modelLines = tipLines('model', modelWhy, [reveal(modelFull)[0], ...(seenModel ? [t('ctl.model.seen.tip', { model: name(seenModel) })] : [])]);

  return (
    <div className={cx('dock', locked && 'locked')} role="group" aria-label={t('ctl.dock.aria')}>
      <div className="dock-left">
        {locked && <span className="dock-lock" aria-hidden="true"><Lock size={12} /></span>}

        {(v.efforts.length > 0 || v.effortOff) && (
          <Tip lines={open === 'effort' ? [] : effortLines} tone={tone(effortWhy, 'effort')} name="dock-effort">
            {(describedBy) => (
              <button
                ref={effortPop.anchor} type="button" className={cx('dockbtn effort', open === 'effort' && 'open', busyEffort !== undefined && 'busy', failure('effort') && 'failed')}
                aria-haspopup="dialog" aria-expanded={open === 'effort'} aria-disabled={effortWhy ? true : undefined} aria-busy={busyEffort !== undefined || undefined}
                aria-label={t('task.meta.effort', { level: effortText })} aria-describedby={describedBy}
                onClick={() => { if (!effortWhy && busyEffort === undefined) toggle('effort', effortPop); }}
              >
                <EffortBars level={effortShown} cap={c.max_effort} />
                <span className="dock-label">{effortText}</span>
                {seenEffort && <Info className="dock-seen" size={12} aria-hidden="true" />}
              </button>
            )}
          </Tip>
        )}
        {open === 'effort' && (
          <div ref={effortPop.pop} className="ctl-pop glass effort" role="dialog" aria-label={t('ctl.effort.label')} data-ctl-pop="" onKeyDown={effortPop.onKeyDown} onBlur={effortPop.onBlur}>
            <EffortRail
              value={c.effort} onChange={(e) => { p.onEffort(e); close(); effortPop.anchor.current?.focus({ preventScroll: true }); }}
              caps={p.caps} maxEffort={c.max_effort} roleName={p.roleName} roleDefault={p.roleDefault} sessionEfforts={c.session_efforts}
              busyTo={busy?.op === 'effort' ? (busyEffort ?? 'default') : null} lockedWhy={locked ?? busyWhy}
              runtimeLevels={v.efforts} runtimeName={p.runtimeName}
              // the one knob's 「关闭思考」 where the model can turn thinking off: chosen at the start only
              coupled={v.effortOff && p.caps?.thinking.includes('off') ? { off: thinkingOff, why: offStart } : null}
            />
          </div>
        )}

        {v.fast && (
          <Tip lines={fastLines} tone={tone(fastWhy, 'fast')} name="dock-fast">
            {(describedBy) => (
              <button
                type="button" role="switch" aria-checked={fastOn} aria-label={t('ctl.fast.label')} aria-describedby={describedBy}
                aria-disabled={fastWait || fastRefused ? true : undefined} aria-busy={fastBusy || undefined}
                className={cx('dockbtn fast', fastOn && 'on', c.fast_state === 'cooldown' && fastOn && 'cool', fastBusy && 'busy', fastRefused && 'refused', failure('fast') && 'failed')}
                onClick={() => { if (!fastWait && !fastRefused && !fastBusy) p.onFast(!c.fast); }}
              >
                <Zap size={14} aria-hidden="true" />
                {fastRefused && <span className="dock-badge" aria-hidden="true"><Lock size={9} strokeWidth={2.6} /></span>}
              </button>
            )}
          </Tip>
        )}

        {c.ultracode_ok && (
          <>
            <Tip lines={open === 'ultracode' ? [] : ultraLines} tone={tone(ultraWhy, 'ultracode')} name="dock-ultracode">
              {(describedBy) => (
                <button
                  ref={ultraPop.anchor} type="button" className={cx('dockbtn ultra', ultraOn && 'on', open === 'ultracode' && 'open', ultraBusy && 'busy', failure('ultracode') && 'failed')}
                  aria-haspopup="dialog" aria-expanded={open === 'ultracode'} aria-label={t('ctl.ultracode.chip')} aria-describedby={describedBy}
                  aria-disabled={ultraWhy ? true : undefined} aria-busy={ultraBusy || undefined}
                  onClick={() => { if (!ultraWhy && !ultraBusy) toggle('ultracode', ultraPop); }}
                >
                  <Waypoints size={14} aria-hidden="true" />
                  <span className="dock-label">{t('ctl.ultracode.chip')}</span>
                  {c.workflows_ok && <span className="dock-badge ok" aria-hidden="true"><Check size={9} strokeWidth={3} /></span>}
                </button>
              )}
            </Tip>
            {open === 'ultracode' && (
              <div ref={ultraPop.pop} className="ctl-pop glass ultra" role="dialog" aria-label={t('ctl.ultracode.chip')} data-ctl-pop="" onKeyDown={ultraPop.onKeyDown} onBlur={ultraPop.onBlur}>
                <div className="pop-switch">
                  <Waypoints size={14} aria-hidden="true" />
                  <b id={`${uid}-ul`}>{t('ctl.ultracode.chip')}</b>
                  <span className="grow" />
                  <button
                    type="button" role="switch" aria-checked={ultraOn} aria-labelledby={`${uid}-ul`} aria-describedby={ultraSwitchWhy ? `${uid}-uw ${uid}-uh` : `${uid}-uh`}
                    aria-disabled={ultraSwitchOff || undefined} aria-busy={ultraBusy || undefined}
                    className={cx('switch', ultraOn && 'on', ultraBusy && 'ctl-busy', ultraSwitchOff && 'ctl-off')}
                    onClick={() => { if (!ultraSwitchOff) p.onUltracode(!c.ultracode); }}
                  ><span /></button>
                </div>
                {ultraSwitchWhy && <p className="pop-why" id={`${uid}-uw`}><Lock size={12} aria-hidden="true" />{ultraSwitchWhy}</p>}
                <p className="pop-hint" id={`${uid}-uh`}>{ultraOn ? t('ctl.ultracode.on.hint', { n: c.max_agents }) : t('ctl.ultracode.start_only.tip')}</p>
                {c.workflows_ok && (
                  <div className="pop-line">
                    <ShieldCheck size={13} aria-hidden="true" />
                    <span>{t('ctl.workflows.allowed')}</span>
                    <span className="grow" />
                    <button
                      type="button" className="btn sm ghost" aria-disabled={locked ? true : undefined}
                      onClick={() => { if (locked) return; p.onRevokeWorkflows(); ultraPop.pop.current?.querySelector<HTMLElement>('[role="switch"]')?.focus({ preventScroll: true }); }}
                    >{t('ctl.workflows.revoke.btn')}</button>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        <Tip lines={open === 'model' ? [] : modelLines} tone={tone(modelWhy, 'model')} name="dock-model" className="shrink">
          {(describedBy) => (
            <button
              ref={modelPop.anchor} type="button" className={cx('dockbtn model', open === 'model' && 'open', modelBusy && 'busy', failure('model') && 'failed')}
              aria-haspopup="dialog" aria-expanded={open === 'model'} aria-label={reveal(modelFull)[0]} aria-describedby={describedBy}
              aria-disabled={modelWhy ? true : undefined} aria-busy={modelBusy || undefined}
              onClick={() => { if (!modelWhy && !modelBusy) toggle('model', modelPop); }}
            >
              <Plain className="dock-label name-full" text={modelFull} />
              <Plain className="dock-label name-cut" text={clipText(modelFull, 12)} />
              {seenModel && <Info className="dock-seen" size={12} aria-hidden="true" />}
              {v.modelSwitch && <ChevronDown className="dock-caret" size={12} aria-hidden="true" />}
            </button>
          )}
        </Tip>
        {open === 'model' && (
          <div ref={modelPop.pop} className="ctl-pop glass model" role="dialog" aria-label={t('ctl.model.list.aria')} data-ctl-pop="" onKeyDown={modelPop.onKeyDown} onBlur={modelPop.onBlur}>
            <ModelPopover
              models={p.models} current={c.model} subagentsKeep={p.subagentsKeep} modelName={name} lockedWhy={locked ?? busyWhy}
              onPick={(id) => { p.onModel(id); close(); modelPop.anchor.current?.focus({ preventScroll: true }); }}
            />
          </div>
        )}
      </div>

      <div className="dock-right">
        {v.context && <ContextRing context={p.context ?? null} caps={p.caps} onRefresh={p.onRefreshContext} lockedWhy={waits('context')} busy={busy?.op === 'context'} />}
        {p.interrupt && (
          <InterruptButton
            agents={p.interrupt.agents} hotkey={p.interrupt.hotkey} inputRef={p.interrupt.inputRef} armed={p.interrupt.armed} lockedWhy={locked}
            onInterrupt={p.onInterrupt}
          />
        )}
        {p.send}
      </div>
    </div>
  );
}

/** After the task has ended the dock's row is one read-only line, at full strength: the
 *  composer around it is dimmed, this line is not (controls.css). */
export function DockEnded({ effort, model, modelName, spend }: { effort: Effort | null; model: string; modelName?: (id: string) => string; spend: Txt }) {
  const { t, tx } = useI18n();
  return (
    <div className="dock ended">
      <EffortBars level={effort} />
      <span className="dock-ended-line">{t('task.ended.line', { level: effortName(effort), model: (modelName ?? ((id: string) => id))(model), spend: tx(spend) })}</span>
    </div>
  );
}

/** The line the model popover adds under its list for the task's model (docs/anti-laziness-spec.md §5.4: its
 *  reliability, which opens the model's fold), given by the app; none in the galleries. */
export const ModelPopoverLine = createContext<((model: string) => ReactNode) | null>(null);

/** The provider's models as a scrolling list; a filter above it when there are more than eight.
 *  ↑/↓ move between rows, Home and End to the ends; Enter in the filter takes the one match there
 *  is (several matches: the list takes the focus; an empty filter: nothing). `lockedWhy`: nothing
 *  can be chosen now (a locked task, a change in flight). */
export function ModelPopover({ models, current, onPick, subagentsKeep, modelName, lockedWhy }: {
  models: readonly string[]; current: string; onPick: (id: string) => void; subagentsKeep: boolean; modelName?: (id: string) => string; lockedWhy?: string | null;
}) {
  const { t } = useI18n();
  const line = useContext(ModelPopoverLine);
  const uid = useId();
  const [q, setQ] = useState('');
  const [rove, setRove] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const name = modelName ?? ((id: string) => id);
  const needle = q.trim().toLowerCase();
  const shown = needle ? models.filter((m) => m.toLowerCase().includes(needle) || name(m).toLowerCase().includes(needle)) : models;
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
  const pick = (m: string) => { if (!lockedWhy && m !== current) onPick(m); };
  const onListKey = (e: ReactKeyboardEvent) => {
    if (composing(e)) return;
    const all = rows();
    const i = all.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? all[Math.min(all.length - 1, i + 1)] : e.key === 'ArrowUp' ? all[Math.max(0, i - 1)] : e.key === 'Home' ? all[0] : e.key === 'End' ? all[all.length - 1] : null;
    if (to) { e.preventDefault(); to.focus(); }
  };
  const tabAt = rove && shown.includes(rove) ? rove : shown.includes(current) ? current : shown[0];
  return (
    <div className="modelpop">
      {lockedWhy && <p className="pop-why" id={`${uid}-w`}><Lock size={12} aria-hidden="true" />{lockedWhy}</p>}
      {models.length > 8 && (
        <input
          className="modelpop-filter" value={q} spellCheck={false} autoComplete="off" placeholder={t('ctl.model.filter.ph')} aria-label={t('ctl.model.filter.ph')} data-autofocus=""
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); rows()[0]?.focus(); }
            else if (e.key === 'Enter') {
              e.preventDefault();
              const one = filterPick(shown, current, q);
              if (one) pick(one); else if (needle && shown.length > 1) rows()[0]?.focus();
            }
          }}
        />
      )}
      <div ref={list} className="modelpop-list" role="listbox" aria-label={t('ctl.model.list.aria')} aria-describedby={lockedWhy ? `${uid}-w` : undefined} onKeyDown={onListKey}>
        {shown.map((m) => (
          <button
            key={m} type="button" role="option" aria-selected={m === current} aria-disabled={lockedWhy ? true : undefined} tabIndex={m === tabAt ? 0 : -1} onFocus={() => setRove(m)}
            className={cx('modelpop-row', m === current && 'on')} onClick={() => pick(m)}
          >
            <Plain className="modelpop-name" text={name(m)} />
            {name(m) !== m && <Plain className="modelpop-id mono" text={m} />}
            {m === current && <Check className="modelpop-check" size={13} aria-hidden="true" />}
          </button>
        ))}
      </div>
      {subagentsKeep && <p className="pop-hint">{t('ctl.model.subagents.hint')}</p>}
      {line?.(current)}
    </div>
  );
}

/** The wedge of a pie from twelve o'clock, clockwise, for a share of 0 to 100 (a 16-unit box). */
function pieWedge(percent: number): string {
  const r = 6, a = (Math.min(percent, 99.99) / 100) * 2 * Math.PI;
  const x = 8 + r * Math.sin(a), y = 8 - r * Math.cos(a);
  return `M8 8 L8 ${8 - r} A${r} ${r} 0 ${a > Math.PI ? 1 : 0} 1 ${x.toFixed(3)} ${y.toFixed(3)} Z`;
}

/** How full the context window is: a small pie and its share as a figure, so it reads as a gauge and
 *  never as a spinner, amber from `CONTEXT_NEAR` and red from `CONTEXT_FULL` (QA F12). A click asks
 *  for a fresh figure; while that request holds the control lane the ring says so (`busy`, QA F15). */
export function ContextRing({ context, caps, onRefresh, lockedWhy, busy = false }: {
  context: ContextInfo | null; caps?: ModelCaps | null; onRefresh: () => void; lockedWhy?: string | null; busy?: boolean;
}) {
  const { tx, fmt } = useI18n();
  const view = contextText(context, caps);
  if (!view) return null;
  const lines = [...(lockedWhy ? [lockedWhy] : []), ...view.tips.map((d) => tx(d))];
  return (
    <Tip lines={lines} align="end" tone={lockedWhy ? 'lock' : null} name="dock-context">
      {(describedBy) => (
        <button
          type="button" className={cx('dockbtn ring', contextTone(view.percent), busy && 'busy')} aria-label={tx(view.tips[0])} aria-describedby={describedBy}
          aria-disabled={lockedWhy ? true : undefined} aria-busy={busy || undefined} onClick={() => { if (!lockedWhy && !busy) onRefresh(); }}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="7" className="ring-track" />
            {view.percent > 0 && <path d={pieWedge(view.percent)} className="ring-fill" />}
          </svg>
          <span className="ring-pct" aria-hidden="true">{fmt.percent(view.percent / 100)}</span>
        </button>
      )}
    </Tip>
  );
}

/** How long the first Esc holds its question. */
const CONFIRM_MS = 2000;
const TEXT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number']);
const INTERACTIVE = 'button, a[href], input, select, textarea, summary, [contenteditable="true"], [contenteditable=""], [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="option"], [role="tab"], [role="menuitem"], [role="slider"], [role="spinbutton"], [role="combobox"], [role="textbox"], [role="treeitem"], [role="gridcell"]';
/** Cards, the dock, the tray, the composer: Esc inside them backs out of something, it never interrupts. */
const CONTROL_AREAS = '.qcard, .wfcard, .inline-approval, .acard, .agent-block, .bgtray, .dock, .ctl-pop, .composer, .prompt';
function escFocus(el: Element | null, box: HTMLTextAreaElement | null): EscFocus {
  if (!el || el === document.body || el === document.documentElement) return 'none';
  if (box && el === box) return 'message';
  if ((el instanceof HTMLInputElement && TEXT_TYPES.has(el.type)) || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable)) return 'other-input';
  if (el.matches(INTERACTIVE) || el.closest(CONTROL_AREAS)) return 'control';
  return 'none';
}

/** 「打断」. Esc triggers it from the task's message box when it is empty, or when the focus is on
 *  nothing that takes keys (the page, the conversation's text): never from a card, the dock, the
 *  tray or any other control, never while an input method is composing, and never while a
 *  popover, an overlay or a dialog is open (`escInterrupts`). While subagents or workflows are live
 *  the first Esc only asks (for 2 s) and the second one interrupts; a click on the button is
 *  deliberate and interrupts at once. A locked task's button is off, with the reason, and Esc does nothing. */
export function InterruptButton({ agents, onInterrupt, hotkey = true, inputRef, armed: armedProp, lockedWhy }: {
  agents: number; onInterrupt: () => void; hotkey?: boolean; inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Development only: the gallery shows the question without a key press. */
  armed?: boolean;
  lockedWhy?: string | null;
}) {
  const { t } = useI18n();
  const [armedAt, setArmedAt] = useState<number | null>(null);
  const armed = !lockedWhy && (armedProp ?? armedAt !== null);
  const state = useRef({ agents, onInterrupt, armedAt, lockedWhy });
  state.current = { agents, onInterrupt, armedAt, lockedWhy };
  useEffect(() => {
    if (armedAt === null) return;
    const id = window.setTimeout(() => setArmedAt(null), CONFIRM_MS);
    return () => window.clearTimeout(id);
  }, [armedAt]);
  useEffect(() => {
    if (!hotkey) return;
    // what had the focus last: when it is gone from the page (a card's button once its card was
    // answered, the tray's 「停止」 once its command stopped), the focus is on nothing without the user
    // having put it there, and the Esc that follows asks first (escAsksFirst, QA F2)
    let last: Element | null = null;
    const onIn = (e: FocusEvent) => { last = e.target as Element; };
    const onKey = (e: KeyboardEvent) => {
      // composing: the key belongs to the input method
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const s = state.current;
      if (s.lockedWhy) return;
      if (document.querySelector('[data-ctl-pop], .scrim, [role="dialog"], [aria-modal="true"]')) return;
      const box = inputRef?.current ?? null;
      const focus = escFocus(document.activeElement, box);
      if (!escInterrupts(focus, !!box && box.value === '')) return;
      e.preventDefault();
      const lost = focus === 'none' && !!last && !last.isConnected;
      if (escAsksFirst(s.agents, lost) && s.armedAt === null) setArmedAt(Date.now());
      else { setArmedAt(null); s.onInterrupt(); }
    };
    document.addEventListener('focusin', onIn, true);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('focusin', onIn, true); window.removeEventListener('keydown', onKey); };
  }, [hotkey, inputRef]);
  return (
    <Tip lines={lockedWhy ? [lockedWhy] : []} tone="lock" align="end" name="dock-interrupt">
      {(describedBy) => (
        <span className="stop-host">
          <button
            type="button" className={cx('dockbtn stop', armed && 'armed')} aria-disabled={lockedWhy ? true : undefined} aria-describedby={describedBy}
            aria-keyshortcuts={hotkey ? 'Escape' : undefined}
            onClick={() => { if (lockedWhy) return; setArmedAt(null); onInterrupt(); }}
          >
            {lockedWhy ? <Lock size={11} aria-hidden="true" /> : <Square size={11} aria-hidden="true" />}
            <span className="dock-label">{t('task.interrupt.btn')}</span>
            {hotkey && <span className="dock-kbd" aria-hidden="true"><Kbd>{t('key.esc')}</Kbd></span>}
          </button>
          <span className="stop-confirm glass" role="status" aria-live="polite" hidden={!armed}>{armed ? t('task.interrupt.confirm', { n: agents }) : null}</span>
        </span>
      )}
    </Tip>
  );
}

// ================================================================ conversation (§8.3 items 3 to 7, 10)

/** One collapsed line with a token count; expanded, the thinking as plain text. It shimmers while
 *  the block is still being written. */
export function ThinkingBlock({ text, tokens, redacted, live, open: openProp, onToggle }: {
  text: string; tokens: number | null; redacted?: boolean; live?: boolean;
  /** When the caller holds the state (the mock's `think=1` hook); otherwise the block does. */
  open?: boolean; onToggle?: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const [own, setOwn] = useState(false);
  const id = useId();
  const open = openProp ?? own;
  const none = redacted || !text;
  return (
    <div className={cx('think', open && 'open')}>
      <button type="button" className="think-line" aria-expanded={open} aria-controls={id} onClick={() => { setOwn(!open); onToggle?.(!open); }}>
        <ChevronRight size={13} className={cx('chev', open && 'open')} aria-hidden="true" />
        <Brain size={13} aria-hidden="true" />
        <span className={live ? 'shimmer' : undefined}>{tokens != null ? t('task.thinking.line', { tokens }) : t('ctl.thinking.label')}</span>
      </button>
      <div id={id} className="think-body" hidden={!open}>
        {open && (none ? <p className="think-none">{t('task.thinking.none')}</p> : <RevealedText text={text} className="think-text" />)}
      </div>
    </div>
  );
}

/** A turn line that is not an ordinary one: interrupted (neutral, no error list), held (one quiet
 *  line for a run of them), or stopped by the spend limit. */
export function TurnLine({ kind, held = 1, cost }: { kind: 'interrupted' | 'held' | 'budget'; held?: number; cost?: number | null }) {
  const { t, fmt } = useI18n();
  if (kind === 'held') return <div className="turn-held"><Pause size={12} aria-hidden="true" /><span>{held > 1 ? t('task.turn.held_n', { n: held }) : t('task.turn.held')}</span></div>;
  return (
    <div className={cx('turn', kind === 'budget' ? 'ctl-limit' : 'ctl-cut')}>
      {kind === 'budget' ? <CircleDollarSign size={13} aria-hidden="true" /> : <Square size={11} aria-hidden="true" />}
      <span>{t(kind === 'budget' ? 'task.turn.budget' : 'task.turn.interrupted')}</span>
      {cost != null && <span className="dim">{fmt.usd(cost)}</span>}
    </div>
  );
}
/** The mark on a turn nobody asked for: a finished background task woke the agent. */
export function AutoTurnTag() {
  const { t } = useI18n();
  return <span className="turn-auto"><Bot size={11} aria-hidden="true" />{t('task.turn.auto')}</span>;
}

/** Something the core itself tells the user about a task: the app's own voice. No host event can
 *  produce this style. `block`: the task was stopped or a change failed. When the message carries
 *  the agent process's own words (`task.ctl.failed {detail}`), they are not part of this note: they
 *  stand under it, in the agent's style, under their label. */
export function CoreNote({ msg: m, tone = 'info', op = null }: {
  msg: CoreText; tone?: 'info' | 'block';
  /** A change that failed: the change it was (`busy.op`), which names it. */
  op?: string | null;
}) {
  const parts = useCoreParts();
  const { core, host } = parts(m, op);
  return (
    <div className="ctl-corewrap">
      <div className={cx('note ctl-core', tone === 'block' && 'bad')}><ShieldCheck size={13} aria-hidden="true" /><span>{core}</span></div>
      {host != null && <div className="ctl-corehost"><HostLine text={host} /></div>}
    </div>
  );
}
/** The core's notice of a host the proxy refused an agent's own sign-in (runtime-spec §7.2, R1), with what the user can do
 *  where the runtime's entry is their own (src/runtimes.ts `hostToAllow`): 「允许这个主机」 writes the host into the entry
 *  (`add_own_login_host`); while that runs the button waits, then a line says the host is allowed. `runtime` and `host`
 *  are said in the sentences as data. */
export function HostRefusedNote({ msg: m, runtime, host, state, onAllow }: {
  msg: CoreText; runtime: string; host: string; state: 'offer' | 'busy' | 'done'; onAllow: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="ctl-corewrap" data-host-refused="">
      <CoreNote msg={m} />
      {state === 'done'
        ? <p className="ctl-hostdone" role="status"><Check size={12} aria-hidden="true" />{t('task.host.allowed', { runtime })}</p>
        : (
          <Tip lines={[t('task.host.allow.tip', { host, runtime })]} name="host-allow">
            {(describedBy) => (
              <button type="button" className="btn sm ctl-hostact" data-act="allow-host" disabled={state === 'busy'} aria-busy={state === 'busy' || undefined} aria-describedby={describedBy} onClick={onAllow}>
                {state === 'busy' ? <span className="spin sm" aria-hidden="true" /> : <ShieldPlus size={13} aria-hidden="true" />}{t('task.host.allow')}
              </button>
            )}
          </Tip>
        )}
    </div>
  );
}
/** An error the agent process gave its own code (`host.*`), said from the catalog. When the code's
 *  message is Claude Code's words (`HOST_WORDS`: a model request that failed, "API Error: …"), they
 *  stand under the sentence, under their label, as plain text: never as the agent's answer. */
export function HostError({ code, text }: { code: `host.${string}`; text: string }) {
  const { host } = useI18n();
  // the program the task runs on, for the sentences that name it (`host.settings_rejected`, runtime-spec §10.1 item 11)
  const program = useProgramName();
  return (
    <div className="ctl-corewrap">
      <div className="note error"><TriangleAlert size={13} aria-hidden="true" /><span>{host({ code, args: { runtime: program } })}</span></div>
      {HOST_WORDS.has(code) && text && <div className="ctl-corehost"><HostLine text={text} /></div>}
    </div>
  );
}
/** A change of controls the core applied (`controlNotes`), or another note the reducer made. */
export function CtlNote({ note }: { note: Txt }) {
  const { tx } = useI18n();
  return <div className="note ctl-note"><span>{tx(note)}</span></div>;
}
/** What the agent program said (a `notice` event): the agent's style, under its program's name, as plain text. */
export function HostNotice({ text }: { text: string }) {
  const { t } = useI18n();
  const program = useProgramName();
  return <div className="note ctl-cc"><span className="cc-label">{t('task.runtime_notice.label', { runtime: program })}</span><div className="cc-body"><RevealedText text={text} className="cc-text" /></div></div>;
}

/** Who asked: the kind the core checked and the end of the agent's id. No name the model chose. */
export function AgentTag({ agent }: { agent: AgentRef }) {
  const { tx } = useI18n();
  const a = agentLabel(agent);
  return (
    <span className="sub-tag agent-tag">
      {tx(a.label)}
      {/* the kind, unless the label already says it (a workflow agent) */}
      {a.kind && a.kind !== WORKFLOW_KIND && <span className="mono">{a.kind}</span>}
      {a.tail && <span className="mono agent-tail">{a.tail}</span>}
    </span>
  );
}

/** The step row's text once a question is settled. */
export function QuestionOutcome({ outcome }: { outcome: 'answered' | 'declined' | 'cancelled' }) {
  const { t } = useI18n();
  return <span className={cx('q-outcome', outcome)}>{t(`task.question.${outcome}`)}</span>;
}

/** Where a question's tab stop is: an option, the "other" box, or the notes. */
type QStop = number | 'other' | 'notes';

/** The question card (`AskUserQuestion`), where the step is. Keys, while focus is in the card:
 *  ↑/↓ between the rows of a question (its options, the "other" box, the notes), Space toggles,
 *  1 to 4 pick an option of the focused question (not in a text box), Tab goes to the next
 *  question (each question is one tab stop), Ctrl+Enter answers from anywhere in the card. A
 *  single choice is never cleared by choosing it again. While the answer is on its way nothing
 *  in the card changes. */
export function QuestionCard({ questions, onAnswer, onDecline, busy, failed, initial }: {
  questions: readonly QuestionView[]; onAnswer: (answers: AnswerReq[]) => void; onDecline: () => void;
  /** Choices to start from, by question (default: none). */
  initial?: readonly QPick[];
  /** The answer is on its way to the core. */
  busy?: boolean;
  /** Why the last answer was refused (`task.question.mismatch`); the card stays open. */
  failed?: CoreText | null;
}) {
  const { t, msg } = useI18n();
  const uid = useId();
  const root = useRef<HTMLElement>(null);
  const [picks, setPicks] = useState<QPick[]>(() => questions.map((_, i) => initial?.[i] ?? emptyPick()));
  // the option whose preview shows: the one last focused or pointed at, per question
  const [active, setActive] = useState<Record<number, number>>({});
  // roving focus per question: where the focus is is the question's tab stop while it is there
  const [rove, setRove] = useState<Record<number, QStop | null>>({});
  const set = (qi: number, f: (p: QPick) => QPick) => { if (!busy) setPicks((all) => questions.map((_, i) => (i === qi ? f(all[i] ?? emptyPick()) : all[i] ?? emptyPick()))); };
  const can = answerable(questions, picks) && !busy;
  const answer = () => { if (can) onAnswer(answerPayload(questions, picks)); };
  const rowsOf = (qi: number) => [...(root.current?.querySelectorAll<HTMLElement>(`[data-q="${qi}"] [data-row]`) ?? [])];

  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (composing(e)) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); answer(); return; }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const el = e.target as HTMLElement;
    const block = el.closest<HTMLElement>('[data-q]');
    if (!block) return;
    const qi = Number(block.dataset.q);
    const rows = rowsOf(qi);
    const at = rows.indexOf(el.closest<HTMLElement>('[data-row]') ?? el);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (at < 0) return;
      e.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    } else if (/^[1-4]$/.test(e.key) && !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      const o = questions[qi]?.options[Number(e.key) - 1];
      if (o) { e.preventDefault(); set(qi, (p) => pickOption(questions[qi], p, o.label)); rows[Number(e.key) - 1]?.focus(); }
    }
  };

  return (
    <section ref={root} className={cx('qcard', busy && 'busy')} aria-labelledby={`${uid}-t`} aria-busy={busy || undefined} onKeyDown={onKeyDown}>
      <header className="q-head">
        <MessageCircleQuestion size={15} aria-hidden="true" />
        <h3 id={`${uid}-t`}>{t('task.question.title')}</h3>
      </header>
      {questions.map((q, qi) => {
        const pick = picks[qi] ?? emptyPick();
        const chosen = q.options.findIndex((o) => pick.labels.includes(o.label));
        const shownAt = active[qi] ?? chosen;
        const preview = q.options[shownAt]?.preview;
        const stop: QStop = rove[qi] ?? (chosen >= 0 ? chosen : pick.other.trim() || !q.options.length ? 'other' : 0);
        const tab = (s: QStop) => (s === stop ? 0 : -1);
        const roveTo = (s: QStop) => setRove((r) => ({ ...r, [qi]: s }));
        return (
          <div
            key={qi} className="q-block" data-q={qi}
            onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setRove((r) => ({ ...r, [qi]: null })); }}
          >
            {q.header && <div className="q-header"><Quote size={11} aria-hidden="true" /><Plain text={q.header} /></div>}
            <div className="q-text" id={`${uid}-q${qi}`}>
              {questions.length > 1 && <span className="q-num mono">{qi + 1}</span>}
              <Plain text={q.question} />
              {q.multi && <span className="q-multi">{t('task.question.multi')}</span>}
            </div>
            <div className="q-opts" role={q.multi ? 'group' : 'radiogroup'} aria-labelledby={`${uid}-q${qi}`}>
              {q.options.map((o, oi) => {
                const on = pick.labels.includes(o.label);
                return (
                  <button
                    key={oi} type="button" data-row="" role={q.multi ? 'checkbox' : 'radio'} aria-checked={on} aria-disabled={busy || undefined} tabIndex={tab(oi)}
                    className={cx('q-opt', on && 'on', q.multi && 'multi')}
                    onClick={() => set(qi, (p) => pickOption(q, p, o.label))}
                    onFocus={() => { setActive((a) => ({ ...a, [qi]: oi })); roveTo(oi); }} onPointerEnter={() => setActive((a) => ({ ...a, [qi]: oi }))}
                  >
                    <span className="q-mark" aria-hidden="true">{on && <Check size={11} strokeWidth={3} />}</span>
                    <span className="q-body">
                      <b><Plain text={o.label} /></b>
                      {o.description && <Plain className="q-desc" text={o.description} />}
                    </span>
                    <span className="q-key" aria-hidden="true"><Kbd>{oi + 1}</Kbd></span>
                  </button>
                );
              })}
              <div className={cx('q-opt other', pick.other.trim() && 'on', q.multi && 'multi')}>
                <span className="q-mark" aria-hidden="true">{pick.other.trim() && <Check size={11} strokeWidth={3} />}</span>
                <input
                  data-row="" tabIndex={tab('other')} value={pick.other} maxLength={1000} readOnly={busy} placeholder={t('task.question.other.ph')} aria-label={t('task.question.other.ph')}
                  onFocus={() => roveTo('other')} onChange={(e) => set(qi, (p) => pickOther(q, p, e.target.value))}
                />
              </div>
            </div>
            {preview && <RevealedText text={preview} className="q-preview" />}
            <input
              className="q-notes" data-row="" tabIndex={tab('notes')} value={pick.notes} maxLength={1000} readOnly={busy} placeholder={t('task.question.notes.ph')} aria-label={t('task.question.notes.ph')}
              onFocus={() => roveTo('notes')} onChange={(e) => set(qi, (p) => ({ ...p, notes: e.target.value }))}
            />
          </div>
        );
      })}
      {failed && <div className="q-failed" role="alert"><TriangleAlert size={13} aria-hidden="true" /><span>{msg(failed)}</span></div>}
      <footer className="q-foot">
        <button type="button" className="btn deny" disabled={busy} onClick={onDecline}><X size={13} aria-hidden="true" />{t('task.question.decline.btn')}</button>
        <span className="grow" />
        <span className="hint q-keys" aria-hidden="true"><Kbd>{t('key.ctrl')}</Kbd><Kbd>{t('key.enter')}</Kbd></span>
        <button type="button" className="btn q-answer" disabled={!can} aria-keyshortcuts="Control+Enter" onClick={answer}>{busy ? <span className="spin sm" /> : <Check size={13} aria-hidden="true" />}{t('task.question.answer.btn')}</button>
      </footer>
    </section>
  );
}

/** §8.4: a waiting question in the inspector: the title, the first question's text, how many
 *  questions there are, and the button that opens the task, where the card is answered. */
export function InspectorQuestionCard({ questions, taskName, onOpen }: {
  questions: readonly QuestionView[];
  /** The task's name, the user's own text. */
  taskName?: string | null;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const first = questions[0];
  if (!first) return null;
  return (
    <div className="acard ctl-iq">
      <div className="ac-top">
        <span className="step-ic ctl-iq-ic"><MessageCircleQuestion size={13} aria-hidden="true" /></span>
        <span className="ac-tool ctl-iq-title">{t('task.question.title')}</span>
        <span className="grow" />
        {taskName && <Plain className="ctl-iq-task" text={taskName} />}
      </div>
      <RevealedText text={first.question} className="ctl-iq-q" />
      <div className="ac-actions">
        <span className="ctl-iq-n">{t('inspector.question.count', { n: questions.length })}</span>
        <span className="grow" />
        <button type="button" className="btn ctl-iq-open" onClick={onOpen}>{t('inspector.question.open.btn')}<ChevronRight size={13} aria-hidden="true" /></button>
      </div>
    </div>
  );
}

/** The approval of a `Workflow` call. The script's name and description are the model's words:
 *  they sit in a framed block under a label that says so, never in a sentence of the app. The
 *  core's reason is shown when it says more than the title and the facts line do (its usual
 *  `policy.ask.workflow` says nothing else). */
export function WorkflowApproval({ reason, workflow, script, maxAgents, agent, onDeny, onOnce, onAlways, busy }: {
  /** The core's reason (`policy.ask.workflow`). */
  reason: CoreText;
  workflow: WorkflowMeta | null;
  script: string;
  maxAgents: number;
  agent?: AgentRef | null;
  onDeny: () => void; onOnce: () => void;
  /** 「本任务内都允许」: `api.respond(task, request, true, true)`. */
  onAlways: () => void;
  busy?: boolean;
}) {
  const { t, msg, fmt } = useI18n();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const code = typeof reason === 'string' ? parseCoreText(reason)?.code : reason?.code;
  return (
    <section className="wfcard" aria-labelledby={`${uid}-t`}>
      <header className="wf-head">
        <Waypoints size={15} aria-hidden="true" />
        <h3 id={`${uid}-t`}>{t('task.workflow.title')}</h3>
        {agent && <AgentTag agent={agent} />}
      </header>
      {code !== 'policy.ask.workflow' && <p className="wf-why">{msg(reason)}</p>}
      <figure className="wf-model">
        <figcaption><Quote size={11} aria-hidden="true" />{t('task.workflow.model_block.label')}</figcaption>
        {workflow?.name ? <RevealedText text={workflow.name} className="wf-name" /> : <p className="wf-unnamed">{t('task.workflow.unnamed')}</p>}
        {workflow?.description && <RevealedText text={workflow.description} className="wf-desc" />}
      </figure>
      <p className="wf-facts">{t('task.workflow.facts', { n: maxAgents })}</p>
      <Fold className="wf-script" label={t('task.workflow.script.btn')} preview={workflow ? fmt.size(workflow.bytes) : undefined} open={open} onToggle={() => setOpen((v) => !v)}>
        <p className="wf-note">{t('task.workflow.script.note')}</p>
        <RevealedText text={script} />
      </Fold>
      <footer className="wf-foot">
        <button type="button" className="btn deny" disabled={busy} onClick={onDeny}><X size={13} aria-hidden="true" />{t('task.workflow.deny.btn')}</button>
        <span className="grow" />
        <button type="button" className="btn allow" disabled={busy} onClick={onOnce}><Check size={13} aria-hidden="true" />{t('task.workflow.once.btn')}</button>
        <button type="button" className="btn wf-always" disabled={busy} onClick={onAlways}>{t('task.workflow.always.btn')}</button>
      </footer>
    </section>
  );
}

/** The icon and tint of each class of the action vocabulary (runtime-spec §8.5: a step's and a card's icon come from
 *  the call's class), and of the app's own tools by id. A class the window does not know is `other` (§8.1). */
export const CLASS_LOOK: Readonly<Record<ActionClass, { icon: LucideIcon; kind: string }>> = {
  read: { icon: FileText, kind: 'read' },
  write: { icon: FilePen, kind: 'write' },
  edit: { icon: Pencil, kind: 'write' },
  run_command: { icon: SquareTerminal, kind: 'exec' },
  search: { icon: ScanSearch, kind: 'read' },
  list: { icon: FolderOpen, kind: 'read' },
  web_fetch: { icon: Globe, kind: 'web' },
  web_search: { icon: Search, kind: 'web' },
  spawn_agent: { icon: Bot, kind: 'agent' },
  ask_user: { icon: MessageCircleQuestion, kind: 'plan' },
  plan: { icon: ListTodo, kind: 'plan' },
  workflow: { icon: Waypoints, kind: 'agent' },
  skill: { icon: Sparkles, kind: 'read' },
  app_tool: { icon: Wrench, kind: 'plan' },
  internal: { icon: Cog, kind: 'other' },
  other: { icon: Wrench, kind: 'other' },
};
export const APP_TOOL_ICON: Readonly<Record<string, LucideIcon>> = {
  memory_search: Brain, memory_propose: BookmarkPlus, run_check: ListChecks, view_changes: FileDiff, plan_propose: ChartGantt, stage_inputs: Inbox,
  submit_plan: Send, submit_change: Send, submit_tests: Send, submit_review: Send, ask_user: MessageCircleQuestion,
};
/** A call's icon and tint: its class's, one of the app's own tools by its id. */
export function classLook(a: ActionLike | null | undefined): { icon: LucideIcon; kind: string } {
  const base = CLASS_LOOK[a?.class ?? 'other'];
  const id = a?.class === 'app_tool' ? a.facets?.id : null;
  const icon = id ? own(APP_TOOL_ICON, id) : undefined;
  return icon ? { ...base, icon } : base;
}

/** A call's name in the language shown, as text (the activity's summary, the working line): the tool map's label, an
 *  app tool's name, the class's label (`toolLabel`). A call of class `other` without a label of its map, or one the
 *  core sent no action with, is named by its raw tool name (§8.5: "else the tool name"). */
export function useCallName(): (a: ActionLike | null | undefined, raw: string) => string {
  const { t, locale } = useI18n();
  return (a, raw) => {
    if (!a || (a.class === 'other' && !a.label)) return raw;
    const l = toolLabel(a);
    if ('k' in l) return t(l.k);
    const r = regLabel(l, locale);
    return 'k' in r ? t(r.k) : r.data;
  };
}

/** A call's icon and name in a step row, an agent's row and a card's head (§8.5): from its class, or its tool map's
 *  label. A call the window names by its raw tool name (`useCallName`) shows it as the id it is, in mono, with the
 *  generic icon: whatever the name (`constructor`, `READ`, a name the model made up), never a label built from it. */
export function ToolLook({ action, name }: { action?: ActionLike | null; name: string }) {
  const { t, locale } = useI18n();
  const look = classLook(action);
  const Icon = look.icon;
  const raw = !action || (action.class === 'other' && !action.label);
  const l = raw ? null : toolLabel(action);
  const r = l && !('k' in l) ? regLabel(l, locale) : null;
  return (
    <>
      <span className={`step-ic k-${look.kind}`}><Icon size={13} aria-hidden="true" /></span>
      {raw ? <Plain className="step-label tool-id mono" text={name} />
        : l && 'k' in l ? <span className="step-label">{t(l.k)}</span>
          : r && 'k' in r ? <span className="step-label">{t(r.k)}</span>
            : <Plain className="step-label" text={r ? r.data : name} />}
    </>
  );
}

/** A runtime's name for a card's chip and the task's notes (D20): the catalog's name of a built-in runtime
 *  (`runtime.<id>.name`), else its registry id as written. */
export function useRuntimeName(): (id: string) => string {
  const { t } = useI18n();
  return (id) => (hasKey(`runtime.${id}.name`) ? t(`runtime.${id}.name` as UiKey) : id);
}

/** The runtime chip of a card and a step (§8.5): the runtime's name and the raw tool name, in mono, quiet. Its
 *  accessible name is the catalog's `approval.runtime_chip`. */
export function RuntimeChip({ runtime, tool }: { runtime: string; tool: string }) {
  const { t } = useI18n();
  const name = useRuntimeName()(runtime);
  return (
    <span className="axn-rt" role="note" aria-label={t('approval.runtime_chip', { runtime: name, tool })}>
      <Plain className="axn-rt-name" text={name} />
      <span className="axn-rt-sep" aria-hidden="true">·</span>
      <Plain className="axn-rt-tool mono" text={tool} />
    </span>
  );
}

/** The mark of a call that ran without asking (§2.3, §8.5 「未经询问」): amber, with its tooltip. */
export function ObservedMark() {
  const { t } = useI18n();
  // inside a step's row (a button) it takes no focus of its own: its words are part of the row's name, the tip shows on hover
  return <Tip lines={[t('action.observed.tip')]} className="axn-observed-tip">{(d) => <span className="badge attn axn-observed" aria-describedby={d}><EyeOff size={11} aria-hidden="true" />{t('action.observed')}</span>}</Tip>;
}

/** How much of an agent's work the app decides, where it falls short (runtime-spec §2.3, §8.2, Q2, Q10): 「有些调用不先问」
 *  where the runtime runs some calls without asking first (`unasked`), 「这个 agent 可能会上网」 where the task's web is
 *  off and the runtime may go online anyway (`web`). Quiet amber badges, each with its sentence as its tooltip and a tab
 *  stop of its own, so the sentence is read by keys too. Nothing where neither holds. */
export function CoverageBadges({ unasked, web }: { unasked: boolean; web: boolean }) {
  const { t } = useI18n();
  const badge = (name: string, icon: ReactNode, text: string, tip: string) => (
    <Tip lines={[tip]} name={name} className="cov-tip">
      {(d) => <span className="badge attn cov-badge" data-cov={name} tabIndex={0} aria-describedby={d}>{icon}{text}</span>}
    </Tip>
  );
  return (
    <>
      {unasked && badge('partial', <EyeOff size={11} aria-hidden="true" />, t('coverage.partial'), t('coverage.partial.tip'))}
      {web && badge('web', <Globe size={11} aria-hidden="true" />, t('coverage.web_unenforced'), t('coverage.web_unenforced.tip'))}
    </>
  );
}

/** A call of a subagent or workflow agent, from the core's own events (such calls have no step). */
export type { AgentAct } from '../controls';

/** The calls of one subagent or workflow agent: the tag, a count, and rows like step rows. A row
 *  that waits for the user shows its approval right there (`approval`). */
export function AgentBlock({ agent, rows, total, denied, approval, defaultOpen = true }: {
  agent: AgentRef;
  /** The newest rows (the reducer keeps 50). */
  rows: readonly AgentAct[];
  /** All calls of this agent, folded ones included, and how many were denied. */
  total: number; denied: number;
  approval?: (row: AgentAct) => ReactNode;
  defaultOpen?: boolean;
}) {
  const { t, msg } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  const waiting = rows.some((r) => r.state === 'pending');
  return (
    // a row's approval answered from the keyboard leaves the focus on the block's head (data-focus-home, QA F2)
    <div className={cx('activity agent-block', waiting && 'attn')} data-focus-home="">
      <button type="button" className="act-head" aria-expanded={open} data-home-target="" onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={14} className={cx('chev', open && 'open')} aria-hidden="true" />
        <AgentTag agent={agent} />
        <span className="act-sum">{t('task.agent.block.sum', { n: total, denied })}</span>
      </button>
      {open && (
        <div className="steps">
          {rows.map((r) => {
            const d = decisionLook(r.state, r.by);
            const status = r.state === 'pending' ? 'attn' : r.state === 'deny' ? 'block' : 'done';
            return (
              <div key={r.id} className={cx('step', status)}>
                <div className="step-row agent-row">
                  <span className="step-rail"><span className="step-dot" /></span>
                  <ToolLook action={r.action} name={r.tool} />
                  <Plain className="step-target" text={r.target} />
                  <span className="grow" />
                  {d.tone === 'ok' ? <span className="quiet-ok"><ShieldCheck size={12} aria-hidden="true" />{t(d.k)}</span> : <span className={`badge ${d.tone}`}>{t(d.k)}</span>}
                </div>
                {r.state === 'pending' && approval?.(r)}
                {r.state === 'deny' && r.reason && <div className="why block agent-why"><ShieldCheck size={12} aria-hidden="true" />{msg(r.reason)}</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ================================================================ background tray (§8.3 item 8)

const BG_ICON: Record<SubtaskRow['kind'], LucideIcon> = { agent: Bot, workflow: Waypoints, shell: SquareTerminal, other: Bot };
const BG_NAME = { agent: 'task.bg.agent', workflow: 'task.bg.workflow', shell: 'task.bg.shell' } as const;
const BG_END = { completed: 'task.bg.done', stopped: 'task.bg.stopped', failed: 'task.bg.failed' } as const;
/** An agent's state is the host's word: it picks one of three dots by an exact match, and is never a class name. */
/** Docked above the composer while there is background work: one row of pills, one a task, that never
 *  wraps (QA F6): a running task's pill says what it does (cut to fit), a finished one only what it was
 *  and how it ended; more than fit scroll sideways. Only background work is listed. A click opens a
 *  row: its words, a workflow's agents, tokens and tool uses, and 「停止」 for a live one, which shows
 *  its stop in flight (QA F15). The model's words in a pill stand after a ruled edge. */
export function BgTray({ rows, now: nowProp, paused, lockedWhy, busyStop = null, onStop, stoppable = true, expanded: expandedProp, onExpand }: {
  /** `subtaskModel(...)`; the tray keeps live rows and those that ended in the last 60 seconds. */
  rows: readonly SubtaskRow[];
  /** The task's runtime can stop a background task (runtime-spec §2.4 `background.stoppable`): 「停止」 is shown. */
  stoppable?: boolean;
  /** A fixed clock (pictures, tests); otherwise the tray keeps its own (`trayWake`). */
  now?: number;
  /** The task is held after an interrupt: the head says what is still running. */
  paused?: boolean;
  /** 「停止」 is off, with this reason: a locked task, or another change that holds the control lane. */
  lockedWhy?: string | null;
  /** The row whose stop is in flight (`busy.to` of a `stop_subtask`). */
  busyStop?: string | null;
  onStop: (id: string) => void;
  expanded?: string | null; onExpand?: (id: string | null) => void;
}) {
  const { t, fmt } = useI18n();
  const [tick, setTick] = useState(() => Date.now());
  const [own, setOwn] = useState<string | null>(null);
  const now = nowProp ?? tick;
  // it draws again by itself only while something it shows can change: every second while a row
  // is live, once when the newest ended row is due to leave, never otherwise
  const wake = nowProp != null ? null : trayWake(rows, now);
  useEffect(() => {
    if (wake == null) return;
    const id = window.setTimeout(() => setTick(Date.now()), Math.max(250, Math.min(wake, 600_000)));
    return () => window.clearTimeout(id);
  }, [wake, tick]);
  const shown = trayRows(rows, now);
  if (!shown.length) return null;
  const expanded = expandedProp !== undefined ? expandedProp : own;
  const toggle = (id: string) => { const to = expanded === id ? null : id; setOwn(to); onExpand?.(to); };
  const running = liveCommands(shown);
  const openRow = shown.find((r) => r.id === expanded);
  const span = (r: SubtaskRow) => (r.durationMs != null && !r.live ? r.durationMs : r.startedAt != null ? Math.max(0, (r.endedAt ?? now) - r.startedAt) : null);
  const stopping = !!openRow && busyStop === openRow.id;
  return (
    // the 「停止」 of a row that stops, pressed from the keyboard, leaves the focus on the row's pill (data-focus-home, QA F2)
    <div className={cx('bgtray glass', paused && 'paused')} data-focus-home="">
      {/* the core's note after the interrupt says how many still run; the tray says what that means for them */}
      {paused && running > 0 && <div className="bg-head"><Pause size={12} aria-hidden="true" /><span>{t('task.bg.paused_head')}</span></div>}
      <div className="bg-pills">
        {shown.map((r) => {
          const Icon = BG_ICON[r.kind];
          const ms = span(r);
          return (
            <button
              key={r.id} type="button" className={cx('bg-pill', r.live ? 'live' : r.status, expanded === r.id && 'open')} aria-expanded={expanded === r.id}
              aria-label={r.live || r.kind === 'other' ? undefined : `${t(BG_NAME[r.kind])} ${t(BG_END[r.status === 'running' ? 'completed' : r.status])}`}
              data-home-target="" onClick={() => toggle(r.id)}
            >
              <Icon size={13} aria-hidden="true" />
              {/* a finished row keeps to its icon and how it ended (its kind is its name); its words and time are in the opened row */}
              {r.live && r.kind !== 'other' && <span className="bg-kind">{t(BG_NAME[r.kind])}</span>}
              {r.live && r.text && <Plain className={cx('bg-text', r.command && 'mono')} text={r.text} />}
              {r.live && ms != null && <span className="bg-time">{fmt.duration(ms)}</span>}
              {r.live ? <span className="spin xs" aria-hidden="true" /> : <span className="bg-end">{t(BG_END[r.status === 'running' ? 'completed' : r.status])}</span>}
            </button>
          );
        })}
      </div>
      {openRow && (
        <div className="bg-detail">
          {openRow.full && <RevealedText text={openRow.full} className={cx('bg-full', openRow.command && 'cmd')} />}
          {openRow.agents.length > 0 && (
            <ul className="bg-agents">
              {openRow.agents.map((a) => (
                <li key={a.id}>
                  <span className={cx('bg-dot', agentStateTone(a.state))} aria-hidden="true" />
                  <span className="bg-agent-said"><Plain text={a.label} /></span>
                  {/* a state Claude Code names that the catalog knows is said in the language shown; any other is the id it is */}
                  {agentStateKey(a.state) ? <span className="bg-agent-state">{t(agentStateKey(a.state)!)}</span> : <Plain className="mono bg-agent-state" text={a.state} />}
                </li>
              ))}
            </ul>
          )}
          {openRow.summary && <RevealedText text={openRow.summary} className="bg-summary" />}
          <div className="bg-facts">
            {/* how long a finished row ran (a running row's pill says it as it goes) */}
            {!openRow.live && span(openRow) != null && <span>{fmt.duration(span(openRow)!)}</span>}
            {openRow.tokens != null && <span>{t('task.tokens', { n: openRow.tokens })}</span>}
            {openRow.toolUses != null && <span>{t('task.agent.block.sum', { n: openRow.toolUses, denied: 0 })}</span>}
            <span className="grow" />
            {openRow.live && stoppable && (
              <Tip lines={!stopping && lockedWhy ? [lockedWhy] : []} tone="lock" align="end" name="bg-stop">
                {(describedBy) => (
                  <button
                    type="button" className={cx('btn sm danger-ghost bg-stop', stopping && 'busy')} aria-disabled={lockedWhy || stopping ? true : undefined} aria-busy={stopping || undefined}
                    aria-describedby={describedBy} onClick={() => { if (!lockedWhy && !stopping) onStop(openRow.id); }}
                  >
                    {lockedWhy && !stopping ? <Lock size={12} aria-hidden="true" /> : <Square size={11} aria-hidden="true" />}{t('task.bg.stop.btn')}
                  </button>
                )}
              </Tip>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ================================================================ spend meter (§8.3 item 9)

/** The header's meter (runtime-spec §7.3, §8.4): its figure by how it counts (dollars at the app's prices, the agent's own
 *  dollars with 「估算」 where it says so, tokens with 「只计 token」, a plan's tokens with 「套餐用量」), the 2 px line of the
 *  spend limit or of the plan's fullest window, and a tooltip that says where the figure comes from, each plan window
 *  with the time it resets in the language shown, and the runtime's own total to compare (in its currency). The
 *  program's name says whose report it is (Q4 b). `usage`: the runtime's usage capabilities. */
export function TaskMeter({ meter, usage }: { meter: MeterSnapshot; usage: UsageCaps }) {
  const { t, tx, fmt, locale } = useI18n();
  const program = useProgramName();
  const basis = meterBasis(meter);
  const line = meterLine(meter);
  const text = tx(meterFigure(meter));
  const tags = meterTags(meter).map((k) => t(k));
  // an amount in another currency as the language writes money; a code Intl does not know, after the amount as written
  const money = (c: MeterCost) => {
    if (c.currency === USD) return fmt.usd(c.amount);
    try { return new Intl.NumberFormat(locale, { style: 'currency', currency: c.currency }).format(c.amount); } catch { return `${fmt.num(c.amount)} ${reveal(c.currency)[0]}`; }
  };
  const lines = runtimeMeterTip(meter, { runtime: program, usage, f: { time: (at) => resetTime(at, locale, Date.now()), money } }).map((d) => tx(d));
  const ratio = line.ratio == null ? null : Math.max(0, Math.min(1, line.ratio));
  const Icon = basis === 'usd' && !(meter.cap_usd == null && meter.unpriced > 0) ? CircleDollarSign : Gauge;
  return (
    <Tip lines={lines} side="down" name="meter" className="spendmeter-host">
      {(describedBy) => (
        <span
          className={`spendmeter ${line.tone}`} data-basis={basis} tabIndex={0} aria-describedby={describedBy} aria-label={[text, ...tags].join(' · ')}
          {...(ratio != null ? { role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(ratio * 100) } : { role: 'note' })}
        >
          <Icon size={12} aria-hidden="true" />
          <span className="spendmeter-text">{text}</span>
          {tags.map((x) => <span key={x} className="spendmeter-tag">{x}</span>)}
          {ratio != null && <span className="spendmeter-line" aria-hidden="true"><i style={{ width: `${ratio * 100}%` }} /></span>}
        </span>
      )}
    </Tip>
  );
}

// ================================================================ manifest and inspector (§8.3 item 11, §8.4)

/** §8.3 item 11: the manifest's card of what the task started with. Effort and its cap, thinking,
 *  the two modes, and the workflow agent limit while ultracode is on; a stage says the pipeline
 *  decided it. `Manifest.controls` is the core's record of the start. */
export function ManifestControls({ controls, stage }: { controls: Controls; stage?: boolean }) {
  const { t, tx, fmt } = useI18n();
  const effort = controls.effort ?? null;
  const onOff = (on: boolean) => t(on ? 'task.manifest.on' : 'task.manifest.off');
  return (
    <section className="mf-card ctl-mf">
      <div className="mf-title"><SlidersHorizontal size={14} aria-hidden="true" />{t('task.manifest.controls.title')}</div>
      <div className="mf-row"><span>{t('ctl.effort.label')}</span><b className="ctl-mf-v"><EffortBars level={effort} cap={controls.max_effort ?? null} />{tx(effortName(effort))}</b></div>
      <div className="mf-row"><span>{t('task.manifest.max_effort')}</span><b>{controls.max_effort ? tx(effortName(controls.max_effort)) : t('roles.effort.max.none')}</b></div>
      <div className="mf-row"><span>{t('ctl.thinking.label')}</span><b>{t(controls.thinking === 'off' ? 'ctl.thinking.off.tab' : 'ctl.thinking.adaptive.tab')}</b></div>
      <div className="mf-row"><span>{t('ctl.fast.label')}</span><b className={cx('ctl-mf-v', controls.fast && 'lit')}><Zap size={12} aria-hidden="true" />{onOff(controls.fast)}</b></div>
      <div className="mf-row"><span>{t('ctl.ultracode.chip')}</span><b className={cx('ctl-mf-v', controls.ultracode && 'lit')}><Waypoints size={12} aria-hidden="true" />{onOff(controls.ultracode)}</b></div>
      {controls.ultracode && <div className="mf-row"><span>{t('task.manifest.agents')}</span><b>{fmt.num(controls.max_agents)}</b></div>}
      {stage && <p className="ctl-mf-note">{t('task.manifest.stage_note')}</p>}
    </section>
  );
}
/** The manifest's limits card, a task capped in tokens: its cap, exact. */
export function ManifestTokenCap({ cap }: { cap: number }) {
  const { t, fmt } = useI18n();
  return <div className="mf-row"><span>{t('task.manifest.tokens_cap')}</span><b>{fmt.num(cap)}</b></div>;
}

/** §8.4: a model request in the inspector's network list: the service, the model and the effort it
 *  went out with; under it the usage and the cost, and who sent it; the gateway's marks beside it.
 *  The tags of a rewrite are ids, listed in the tooltip in mono. Drawn inside the list's row
 *  (`.tl-main`). */
export function NetModelRow({ ev, providerName }: { ev: NetModelEvent; providerName: string }) {
  const { t } = useI18n();
  const u = ev.usage;
  const compact = (v: number) => ({ f: 'compact' as const, v });
  const agent = ev.agent == null ? null : ev.agent === 'invalid' ? { id: '' } : { id: ev.agent };
  const marks = ev.changed.length > 0 || ev.aborted || ev.estimated;
  // the effort and its label stay on one line ("强度 高", "effort Max"): the template's last " · " starts them
  const what = t('inspector.net.model_row', { provider: providerName, model: ev.model ?? '—', level: effortName(ev.effort) });
  const cut = what.lastIndexOf(' · ') + 3;
  return (
    <>
      <div className="tl-line ctl-net-line">
        <Sparkles size={12} aria-hidden="true" />
        <span className="ctl-net-what">{what.slice(0, cut)}<span className="ctl-net-level">{what.slice(cut)}</span></span>
        {marks && (
          <span className="ctl-net-chips">
            {ev.changed.length > 0 && (
              <Tip lines={ev.changed.map((c) => <Plain key={c} className="mono" text={c} />)} align="end" name="net-rewritten">
                {(describedBy) => <span className="badge info ctl-net-chip" tabIndex={0} aria-describedby={describedBy}>{t('inspector.net.rewritten.chip')}</span>}
              </Tip>
            )}
            {ev.aborted && <span className="badge mute ctl-net-chip">{t('inspector.net.aborted.chip')}</span>}
            {ev.estimated && <span className="badge mute ctl-net-chip">{t('inspector.net.estimated.chip')}</span>}
          </span>
        )}
      </div>
      {(u || agent) && (
        <div className="tl-sub ctl-net-sub">
          {u && <span>{t('inspector.net.usage_row', { input: compact(u.input), output: compact(u.output), cache_read: compact(u.cache_read), usd: ev.usd != null ? { f: 'usd', v: ev.usd } : '—' })}</span>}
          {agent && <AgentTag agent={agent} />}
        </div>
      )}
    </>
  );
}

// ================================================================ settings (§8.5, §8.6)

/** §8.5: the role's effort rails, its two switches and the workflow agent limit. A default above
 *  the maximum moves the maximum up to it. The two rails share their columns, so their stops
 *  stand under each other whatever the two pills say. */
export function RoleControlRows({ value, onChange, factor }: {
  value: RoleControls; onChange: (v: RoleControls) => void;
  /** What fast mode costs (the model table's factor); a core that does not say has the switch named plainly. */
  factor: number | null;
}) {
  const { t } = useI18n();
  const fastLabel = factor != null ? t('roles.fast.switch', { factor }) : t('roles.fast.switch.plain');
  const all: ModelCaps = { model: '', efforts: [...EFFORTS], default_effort: null, thinking: [], fast: false, ultracode: false, context_window: null, price: null, source: 'unknown' };
  const setDefault = (e: Effort | null) => onChange({ ...value, default_effort: e, max_effort: e && value.max_effort && effortRank(e) > effortRank(value.max_effort) ? e : value.max_effort });
  const setMax = (e: Effort | null) => onChange({ ...value, max_effort: e, default_effort: e && value.default_effort && effortRank(value.default_effort) > effortRank(e) ? e : value.default_effort });
  const step = (d: number) => onChange({ ...value, max_agents: Math.max(AGENTS_RULE.min, Math.min(AGENTS_RULE.max, value.max_agents + d)) });
  return (
    <div className="role-ctl">
      <div className="role-ctl-title">{t('roles.effort.title')}</div>
      <div className="role-ctl-rails">
        <div className="role-ctl-rail">
          <span className="role-ctl-k">{t('roles.effort.default.label')}</span>
          <EffortRail compact value={value.default_effort} onChange={setDefault} caps={all} label={t('roles.effort.default.label')} noneLabel={t('roles.effort.default.none')} />
        </div>
        <div className="role-ctl-rail">
          <span className="role-ctl-k">{t('roles.effort.max.label')}</span>
          <EffortRail compact value={value.max_effort} onChange={setMax} caps={all} label={t('roles.effort.max.label')} noneLabel={t('roles.effort.max.none')} />
        </div>
      </div>
      <label className="role-ctl-switch">
        <Switch checked={value.fast} onChange={(v) => onChange({ ...value, fast: v })} label={fastLabel} />
        <Zap size={13} aria-hidden="true" /><span>{fastLabel}</span>
      </label>
      <label className="role-ctl-switch">
        <Switch checked={value.ultracode} onChange={(v) => onChange({ ...value, ultracode: v })} label={t('roles.ultracode.switch')} />
        <Waypoints size={13} aria-hidden="true" /><span>{t('roles.ultracode.switch')}</span>
      </label>
      {value.ultracode && (
        <div className="role-ctl-agents">
          <span className="stepper">
            <button type="button" tabIndex={-1} aria-hidden="true" disabled={value.max_agents <= AGENTS_RULE.min} onClick={() => step(-1)}><Minus size={12} /></button>
            <NumField rule={AGENTS_RULE} value={value.max_agents} onChange={(v) => onChange({ ...value, max_agents: v ?? value.max_agents })} aria-label={t('roles.agents.label', { n: value.max_agents })} />
            <button type="button" tabIndex={-1} aria-hidden="true" disabled={value.max_agents >= AGENTS_RULE.max} onClick={() => step(1)}><Plus size={12} /></button>
          </span>
          <span>{t('roles.agents.label', { n: value.max_agents })}</span>
        </div>
      )}
    </div>
  );
}

/** What a service of each protocol is sent when its levels are not set (§2.3): "high" alone for
 *  the Anthropic format, nothing for the OpenAI format. */
const LEVELS_DEFAULT: Record<'anthropic' | 'openai', readonly Effort[]> = { anthropic: ['high'], openai: [] };

/** §8.6: the fold 「能力与价格」 of a third-party service. It edits the `*` entries of `wire`;
 *  what cannot be stored is named under the fold and nothing is handed on. Untouched, the level
 *  chips show what the protocol's default sends (a dashed chip); a chip changed makes the list the
 *  user's, and "use the default" gives it back. A half-filled price says so when the price boxes
 *  are left, not while the second figure is being typed. Mount it with the provider's id as its
 *  `key`: the form is read from `wire` once. */
export function WireFold({ protocol, wire, onChange, open, onToggle }: {
  protocol: 'anthropic' | 'openai';
  wire: WireOpts | undefined;
  onChange: (w: WireOpts) => void;
  open: boolean; onToggle: () => void;
}) {
  const { t, msg, fmt } = useI18n();
  const uid = useId();
  const [form, setForm] = useState(() => wireToForm(wire));
  const [bad, setBad] = useState<string | null>(null);
  const [priceLeft, setPriceLeft] = useState(false);
  const apply = (next: typeof form) => {
    setForm(next);
    const r = wireFromForm(next, wire);
    if (r.ok) { setBad(null); onChange(r.wire); } else setBad(r.field);
  };
  const def = LEVELS_DEFAULT[protocol];
  const levels = form.levels ?? def;
  const toggleLevel = (e: Effort) => apply({ ...form, levels: levels.includes(e) ? levels.filter((x) => x !== e) : [...levels, e] });
  const levelsHint = form.levels === null ? t(protocol === 'anthropic' ? 'providers.wire.levels.default_anthropic' : 'providers.wire.levels.default_openai') : form.levels.length === 0 ? t('providers.wire.levels.none') : null;
  const shownBad = bad === 'prices' && !priceLeft ? null : bad;
  return (
    <Fold className="wirefold" label={t('providers.wire.title')} open={open} onToggle={onToggle}>
      <div className="wirebox">
        <div className="wirebox-row">
          <span className="wirebox-k" id={`${uid}-lv`}>{t('providers.wire.levels.label')}</span>
          {/* the chips, then (once the list is the user's) the way back to the default, always at the
              chips' end; what the list sends is said under them */}
          <div className="wirebox-levels">
            <div className="wirebox-chips" role="group" aria-labelledby={`${uid}-lv`} aria-describedby={levelsHint ? `${uid}-lh` : undefined}>
              {EFFORTS.map((e) => {
                const on = levels.includes(e);
                return (
                  <button key={e} type="button" className={cx('capchip', on && 'on', on && form.levels === null && 'ctl-dflt')} aria-pressed={on} onClick={() => toggleLevel(e)}>
                    {on ? <Check size={12} strokeWidth={2.6} aria-hidden="true" /> : <span className="wirebox-off" aria-hidden="true" />}
                    <span>{t(`effort.${e}.name`)}</span>
                  </button>
                );
              })}
            </div>
            {form.levels !== null && (
              <button type="button" className="btn sm ghost wirebox-reset" onClick={() => apply({ ...form, levels: null })}>
                <RotateCcw size={12} aria-hidden="true" />{t('providers.wire.levels.default.btn')}
              </button>
            )}
          </div>
          {levelsHint && <p className="wirebox-hint" id={`${uid}-lh`}>{levelsHint}</p>}
        </div>
        <div className="wirebox-switches">
          {protocol === 'anthropic' && (
            <label className="role-ctl-switch">
              <Switch checked={form.thinking} onChange={(v) => apply({ ...form, thinking: v })} label={t('providers.wire.thinking.switch')} />
              <span>{t('providers.wire.thinking.switch')}</span>
            </label>
          )}
          <label className="role-ctl-switch">
            <Switch checked={form.ultracode} onChange={(v) => apply({ ...form, ultracode: v })} label={t('providers.wire.ultracode.switch')} />
            <span>{t('providers.wire.ultracode.switch')}</span>
          </label>
        </div>
        <div className="cp-row wirebox-fields">
          <label>{t('providers.wire.window.label')}<NumWithEcho optional rule={WINDOW_RULE} value={form.window} onChange={(v) => apply({ ...form, window: v })} echo={form.window != null ? fmt.compact(form.window) : null} /></label>
        </div>
        <div className="wirebox-row">
          <span className="wirebox-k" id={`${uid}-pr`}>{t('providers.wire.price.label')}</span>
          <div
            className="cp-row wirebox-fields" role="group" aria-labelledby={`${uid}-pr`}
            onFocus={() => setPriceLeft(false)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPriceLeft(true); }}
          >
            <label>{t('providers.wire.price.input')}<NumField optional rule={PRICE_RULE} value={form.priceIn} onChange={(v) => apply({ ...form, priceIn: v })} /></label>
            <label>{t('providers.wire.price.output')}<NumField optional rule={PRICE_RULE} value={form.priceOut} onChange={(v) => apply({ ...form, priceOut: v })} /></label>
          </div>
          <p className="wirebox-hint">{t('providers.wire.price.hint')}</p>
        </div>
        {shownBad && <div className="note error wirebox-bad" role="alert"><TriangleAlert size={13} aria-hidden="true" /><span>{msg({ code: 'provider.wire_invalid', args: { field: shownBad } })}</span></div>}
      </div>
    </Fold>
  );
}
