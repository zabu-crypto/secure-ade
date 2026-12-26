// Small shared visual primitives.
import { ChevronRight, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { reveal } from './api';
import { checkNumber, settleNumber, showNumber, stepNumber, type NumRule } from './numfield';

export type Tone = 'ok' | 'block' | 'attn' | 'info' | 'mute' | 'agent';

/** Ambient presence dot: aurora while the agent works, amber when it needs you. */
export function Orb({ state, size = 10 }: { state: 'running' | 'attn' | 'ok' | 'fail' | 'idle'; size?: number }) {
  return <span className={`orb ${state}`} style={{ width: size, height: size }} aria-hidden="true" />;
}

export function Badge({ tone, children, pulse }: { tone: Tone; children: ReactNode; pulse?: boolean }) {
  return <span className={`badge ${tone} ${pulse ? 'pulse' : ''}`}>{children}</span>;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

/** Shows invisible / bidi-control characters so an approval cannot hide part of a command. */
export function Revealed({ text, className = '' }: { text: string; className?: string }) {
  const [shown, hidden] = reveal(text);
  return (
    <>
      {hidden && <div className="hidden-warn">含有不可见或改变方向的字符，已标为 ⟦U+…⟧</div>}
      <pre className={`code ${className}`}>{shown}</pre>
    </>
  );
}

export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="lg-aurora" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="oklch(0.86 0.12 190)" />
          <stop offset="1" stopColor="oklch(0.72 0.17 290)" />
        </linearGradient>
      </defs>
      <path d="M12 2.2 4.2 5.1v5.7c0 4.9 3.3 9.1 7.8 10.9 4.5-1.8 7.8-6 7.8-10.9V5.1L12 2.2Z" fill="url(#lg-aurora)" opacity="0.95" />
      <path d="m8.6 12.1 2.4 2.4 4.5-4.8" fill="none" stroke="oklch(0.18 0.01 270)" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Six-segment ring: one segment per protection layer. */
export function TrustRing({ segments, size = 20 }: { segments: Tone[]; size?: number }) {
  const r = 9;
  const c = 2 * Math.PI * r;
  const part = c / segments.length;
  const gap = 2.2;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="trustring" aria-hidden="true">
      {segments.map((tone, i) => (
        <circle
          key={i}
          cx="12" cy="12" r={r}
          className={`seg ${tone}`}
          strokeDasharray={`${part - gap} ${c - part + gap}`}
          strokeDashoffset={-i * part}
          transform="rotate(-90 12 12)"
        />
      ))}
    </svg>
  );
}

/** A composer option: what the agent gets, one click to change (Home and the pipeline composer). */
export function Chip({ icon, children, onClick, tone = '', active, locked, title }: { icon: ReactNode; children: ReactNode; onClick?: () => void; tone?: string; active?: boolean; locked?: boolean; title?: string }) {
  return (
    <button type="button" className={`capchip ${tone} ${active ? 'active' : ''} ${locked ? 'locked' : ''}`} onClick={onClick} disabled={locked} title={title}>
      {icon}
      <span>{children}</span>
    </button>
  );
}

/** Network allowlist editor: host names only (the core rejects IPs, wildcards and localhost). */
export function HostEditor({ hosts, onChange }: { hosts: string[]; onChange: (h: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const parts = draft.split(/[\s,，]+/).map((h) => h.trim().toLowerCase()).filter(Boolean);
    if (parts.length) onChange([...new Set([...hosts, ...parts])]);
    setDraft('');
  };
  return (
    <div className="hosted">
      {hosts.map((h) => (
        <span key={h} className="hostchip">
          {h}
          <button type="button" aria-label={`移除 ${h}`} onClick={() => onChange(hosts.filter((x) => x !== h))}><X size={11} /></button>
        </span>
      ))}
      <input
        value={draft}
        placeholder={hosts.length ? '添加域名' : '不允许联网；输入域名后回车添加'}
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (composing(e)) return; if (e.key === 'Enter' || e.key === ' ' || e.key === ',') { e.preventDefault(); add(); } }}
        onBlur={add}
      />
    </div>
  );
}

/** A ref for something that opens in place (a composer panel): brings it into view when it appears,
 *  so a panel that opens under the window's edge is not a click that seems to do nothing. */
export const intoView = (el: HTMLElement | null) => { el?.scrollIntoView({ block: 'nearest' }); };

/** True while an input method is still composing (choosing a candidate for Chinese, Japanese or
 *  Korean text). Enter, Space and Escape then belong to the input method: a key handler that acts
 *  on them must return first, or picking a word submits the form. 229 is what the key reports on
 *  the keydown that starts or continues a composition. */
export const composing = (e: KeyboardEvent): boolean => e.nativeEvent.isComposing || e.keyCode === 229;

/** A number the user types. The text stays as typed while the box has the focus; every valid value
 *  is handed on at once, and leaving the box settles it (pulled into range, or back to the last
 *  good value). Arrow keys step, Shift for ten steps. With `optional`, an empty box means "none"
 *  (null). Rules for reading the text are in src/numfield.ts. */
export function NumField({ value, onChange, rule, optional = false, className = '', placeholder, id, 'aria-label': ariaLabel, disabled = false, 'aria-describedby': describedBy }: {
  value: number | null; onChange: (v: number | null) => void; rule: NumRule; optional?: boolean;
  className?: string; placeholder?: string; id?: string; 'aria-label'?: string;
  /** The box does not apply here (a dollar limit on a plan sign-in, runtime-spec §7.4): greyed, its reason described. */
  disabled?: boolean; 'aria-describedby'?: string;
}) {
  const [text, setText] = useState(() => showNumber(value));
  const [focused, setFocused] = useState(false);
  // follow a value set from outside (a preset button), never while the user is typing
  useEffect(() => { if (!focused) setText(showNumber(value)); }, [value, focused]);
  const check = checkNumber(text, rule);
  const off = focused && !check.ok && check.why !== 'empty';   // an empty box is someone about to type, not a mistake
  const settle = () => {
    const v = settleNumber(text, rule, value, optional ? null : value);
    setText(showNumber(v));
    if (v !== value) onChange(v);
  };
  return (
    <input
      id={id} className={`${className} ${off ? 'off-range' : ''}`.trim()} type="text" inputMode={rule.integer ? 'numeric' : 'decimal'} autoComplete="off" spellCheck={false}
      role="spinbutton" aria-label={ariaLabel} disabled={disabled} aria-describedby={describedBy} aria-valuemin={rule.min} aria-valuemax={rule.max} aria-valuenow={value ?? undefined} aria-invalid={off || undefined}
      title={`${showNumber(rule.min)} – ${showNumber(rule.max)}`} placeholder={placeholder} value={text}
      onFocus={(e) => { setFocused(true); e.currentTarget.select(); }}
      onBlur={() => { setFocused(false); settle(); }}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        const c = checkNumber(t, rule);
        if (c.ok) { if (c.value !== value) onChange(c.value); } else if (optional && c.why === 'empty' && value !== null) onChange(null);
      }}
      onKeyDown={(e) => {
        if (composing(e)) return;
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const v = stepNumber(check.ok ? check.value : value, e.key === 'ArrowUp' ? 1 : -1, rule, e.shiftKey);
          setText(showNumber(v));
          if (v !== value) onChange(v);
        } else if (e.key === 'Enter') settle();
      }}
    />
  );
}

/** A floating dock publishes its height on its host as `--dock-h`: the content that scrolls under
 *  the glass keeps that much room at its end, so the dock never covers the last rows. */
export function useDockHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    const publish = () => host.style.setProperty('--dock-h', `${el.offsetHeight}px`);
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => { ro.disconnect(); host.style.removeProperty('--dock-h'); };
  }, []);
  return ref;
}

/** One quiet line that stands for what is folded behind it (「其余 7 项相同」), and opens it. The
 *  preview names what is inside, so nobody has to open it to find out. */
export function Fold({ label, preview, open, onToggle, children, className = '' }: {
  label: ReactNode; preview?: ReactNode; open: boolean; onToggle: () => void; children: ReactNode; className?: string;
}) {
  const id = useId();
  return (
    <div className={`fold ${open ? 'open' : ''} ${className}`}>
      <button type="button" className="fold-line" aria-expanded={open} aria-controls={id} onClick={onToggle}>
        <ChevronRight size={13} className={`chev ${open ? 'open' : ''}`} />
        <span className="fold-label">{label}</span>
        {preview != null && !open && <span className="fold-preview">{preview}</span>}
        <span className="grow" />
        <span className="fold-act">{open ? '收起' : '展开'}</span>
      </button>
      <div id={id} className="fold-body" hidden={!open}>{open && children}</div>
    </div>
  );
}

export function Empty({ icon, title, hint }: { icon: ReactNode; title: string; hint?: string }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <div className="empty-title">{title}</div>
      {hint && <div className="empty-hint">{hint}</div>}
    </div>
  );
}
