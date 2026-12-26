// The app's tooltip: a control's explanation shown on hover and on keyboard focus, and the control's
// `aria-describedby` text whether it is shown or not, so nothing it says is for mouse users only.
// Made for the controls step (src/views/Controls.tsx) and shared with the views (AU-14).
import { Lock } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import './tip.css';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/** Where a floating piece may reach: the composer or card it belongs to, else the window. */
const BOUNDS = '[data-float-bounds], .composer, .prompt, .task, .modal';
/** The room a floating piece keeps from each edge of its bounds (px), and the narrowest it is made
 *  however narrow the bounds are. */
export const FLOAT_INSET = 4;
export const FLOAT_MIN_W = 120;

/** Puts `pop` at its anchor's left (or right) edge and keeps it inside the bounds: never wider
 *  than the composer, never past its edges. Follows a resize. Returns the cleanup. */
export function follow(anchor: HTMLElement, pop: HTMLElement, align: 'start' | 'end'): () => void {
  const bounds = (anchor.closest(BOUNDS) as HTMLElement | null) ?? document.documentElement;
  const place = () => {
    const host = pop.offsetParent as HTMLElement | null;
    if (!host) return;
    const b = bounds.getBoundingClientRect(), a = anchor.getBoundingClientRect(), h = host.getBoundingClientRect();
    pop.style.setProperty('--ctl-bounds', `${Math.max(FLOAT_MIN_W, Math.floor(b.width) - 2 * FLOAT_INSET)}px`);
    const w = pop.offsetWidth;
    const left = Math.max(b.left + FLOAT_INSET, Math.min(align === 'end' ? a.right - w : a.left, b.right - w - FLOAT_INSET));
    pop.style.left = `${Math.round(left - h.left)}px`;
  };
  place();
  const ro = new ResizeObserver(place);
  ro.observe(bounds); ro.observe(pop);
  return () => ro.disconnect();
}

/** Development only: the gallery names a tooltip to hold it open for a picture. */
const TipHold = createContext<string | null>(null);
export const HoldTip = TipHold.Provider;

export type TipProps = {
  /** The tooltip's lines; an empty list shows nothing. */
  lines: ReactNode[];
  side?: 'up' | 'down';
  align?: 'start' | 'end';
  /** `lock`: the first line is why the control cannot be used. `block`: something failed. */
  tone?: 'lock' | 'block' | null;
  /** The gallery's name for this tooltip (`HoldTip`). */
  name?: string;
  className?: string;
  children: (describedBy: string | undefined) => ReactNode;
};

/** The tooltip shown now, by its way to close: one that opens closes it, so two never stand side by
 *  side (QA F7). */
let shown: (() => void) | null = null;

/** A control with its tooltip: shown on hover and on keyboard focus, and the control's
 *  `aria-describedby` text whether it is shown or not. The focus a click leaves, or that a popover
 *  hands back after a mouse pick, is no keyboard focus (`:focus-visible` says which): it shows nothing,
 *  so no tooltip stays behind once the pointer has gone (QA F7). */
export function Tip({ lines, side = 'up', align = 'start', tone = null, name, className, children }: TipProps) {
  const id = useId();
  const held = useContext(TipHold);
  const [over, setOver] = useState(false);
  const host = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const hide = useCallback(() => setOver(false), []);
  useEffect(() => () => { if (shown === hide) shown = null; }, [hide]);
  const open = () => { if (shown !== hide) shown?.(); shown = hide; setOver(true); };
  const close = () => { if (shown === hide) shown = null; setOver(false); };
  const any = lines.length > 0;
  const show = any && (over || (name != null && held === name));
  useLayoutEffect(() => {
    const a = host.current?.firstElementChild as HTMLElement | null;
    if (show && a && pop.current) return follow(a, pop.current, align);
  }, [show, align]);
  return (
    <span
      ref={host} className={cx('ctl-tiphost', className)}
      onPointerEnter={open} onPointerLeave={close}
      onFocus={(e) => { if ((e.target as Element).matches(':focus-visible')) open(); }} onBlur={close}
    >
      {children(any ? id : undefined)}
      {any && (
        <span ref={pop} id={id} role="tooltip" hidden={!show} className={cx('ctl-tip glass', side, tone)}>
          {lines.map((l, i) => <span key={i} className="ctl-tip-line">{i === 0 && tone === 'lock' && <Lock size={11} aria-hidden="true" />}{l}</span>)}
        </span>
      )}
    </span>
  );
}
