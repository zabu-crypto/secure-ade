// The in-page layout audit, as source text. Evaluate it in any Chromium page: headless Chrome showing
// the mock UI (tests/ui-layout.mjs), or the real WebView2 window over its DevTools port.
//
// It reports what a person would call broken at a glance and what a scroll-width check cannot see:
//
//   spill      a box sticks out of its parent, and the parent does not clip or scroll
//              (an <input> wider than the field that holds it)
//   overlap    two controls or two pieces of text, on the same layer, painted over each other
//   cut        content cut off by an ancestor that hides overflow, with no ellipsis to say so
//   offscreen  a popover, dialog or toast that hangs outside the window
//   squeezed   text standing one character per line, or a text box too narrow to show its content
//              (a column whose fixed neighbours left it no width)
//   hscroll    something scrolls sideways (the caller decides which panes may)
//   small      text under 11 px, or CJK text under 12 px
//   truncated  (information) a control or label whose text is shortened by an ellipsis
//
// Elements placed out of flow on purpose (absolute, fixed, negative margins, transforms) are not
// spill candidates, and overlap is only judged between elements of the same layer, so a dialog over
// the page or a badge on an avatar is not a finding.

export const LAYOUT_AUDIT = String.raw`(() => {
  const TOL = 1.5;
  const de = document.documentElement;
  const vw = de.clientWidth, vh = de.clientHeight;
  const clsOf = (el) => { const c = typeof el.className === 'string' ? el.className : (el.className && el.className.baseVal) || ''; return c.trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.'); };
  const desc = (el) => el.tagName.toLowerCase() + (clsOf(el) ? '.' + clsOf(el) : '');
  const where = (el) => { const p = []; for (let a = el.parentElement, n = 0; a && a !== document.body && n < 3; a = a.parentElement, n++) p.unshift(desc(a)); return p.join(' > '); };
  const label = (el) => String(el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 30);
  const R = (r) => [Math.round(r.l), Math.round(r.t), Math.round(r.r), Math.round(r.b)];
  const cutBy = (r, c) => ({ l: Math.max(r.l, c.l), t: Math.max(r.t, c.t), r: Math.min(r.r, c.r), b: Math.min(r.b, c.b) });
  const some = (r) => r.r - r.l > 1 && r.b - r.t > 1;
  const box = (d) => ({ l: d.left, t: d.top, r: d.right, b: d.bottom });
  const memo = new Map();
  const get = (el) => {
    let i = memo.get(el); if (i) return i;
    const cs = getComputedStyle(el);
    const p = el.parentElement && el !== document.body ? get(el.parentElement) : null;
    const r = box(el.getBoundingClientRect());
    const hidden = (p ? p.hidden : false) || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse';
    const opacity = (p ? p.opacity : 1) * parseFloat(cs.opacity || '1');
    const fixed = cs.position === 'fixed';
    const out = fixed || cs.position === 'absolute';
    const clip = fixed || !p ? { l: 0, t: 0, r: vw, b: vh } : p.kids;
    const ox = cs.overflowX !== 'visible', oy = cs.overflowY !== 'visible';
    const kids = { l: ox ? Math.max(clip.l, r.l) : clip.l, r: ox ? Math.min(clip.r, r.r) : clip.r, t: oy ? Math.max(clip.t, r.t) : clip.t, b: oy ? Math.min(clip.b, r.b) : clip.b };
    const layer = out || cs.position === 'sticky' ? el : (p ? p.layer : el);
    i = { el, cs, r, hidden, opacity, clip, kids, layer, out, p };
    memo.set(el, i); return i;
  };
  const shown = (i) => !i.hidden && i.opacity > 0.02 && some(cutBy(i.r, i.clip));
  const out = { vw, vh, doc: [de.scrollWidth, de.clientWidth], findings: [], minText: 99 };
  const seen = new Set();
  const add = (kind, el, extra) => {
    const key = kind + ' ' + desc(el) + ' < ' + where(el) + (extra && extra.other ? ' ~ ' + extra.other : '');
    if (seen.has(key)) return; seen.add(key);
    out.findings.push(Object.assign({ kind, key, el: desc(el), in: where(el), text: label(el), rect: R(get(el).r) }, extra || {}));
  };
  const CONTROL = 'input, select, textarea, button, a[href], summary, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="menuitem"], [role="option"]';
  const all = [...document.body.querySelectorAll('*')].filter((el) => !el.closest('.aurora, script, style, noscript') && !(el instanceof SVGElement && el.tagName.toLowerCase() !== 'svg'));
  const ownText = (el) => { for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) return n.textContent.trim(); return ''; };
  // the nearest ancestor that scrolls sideways and really has somewhere to scroll to
  const scrollerX = (el) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const c = get(a).cs.overflowX; if ((c === 'auto' || c === 'scroll') && a.scrollWidth > a.clientWidth + 1) return a; } return null; };

  const content = [];   // what overlap is judged between: controls and text
  for (const el of all) {
    const i = get(el);
    if (i.hidden || !(i.r.r - i.r.l) || !(i.r.b - i.r.t)) continue;
    const cs = i.cs;

    // sideways scroll
    if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1 && shown(i)) add('hscroll', el, { by: el.scrollWidth - el.clientWidth });

    const text = ownText(el);
    const control = el.matches(CONTROL);
    if (text) {
      const fs = parseFloat(cs.fontSize);
      if (shown(i)) {
        if (fs < out.minText) out.minText = fs;
        const cjk = /[぀-ヿ㐀-鿿가-힯＀-￯　-〿]/.test(text);
        if (fs < 11 || (cjk && fs < 12)) add('small', el, { px: fs });
      }
    }
    // offscreen: content of a floating layer (popover, dialog, toast) that hangs outside the window,
    // where nothing can scroll it into view. Checked before the visibility gate: it may be wholly outside.
    if ((text || control) && i.opacity > 0.02 && i.r.r - i.r.l > 2 && i.r.b - i.r.t > 2) {
      const L = get(i.layer);
      const whole = i.clip.l === 0 && i.clip.t === 0 && i.clip.r === vw && i.clip.b === vh;
      const by = Math.max(i.r.r - vw, -i.r.l, i.r.b - vh, -i.r.t);
      if (L.out && whole && by > TOL && cs.clipPath === 'none' && cs.clip === 'auto') add('offscreen', el, { by: Math.round(by) });
    }
    if (!shown(i)) continue;

    // spill: out of a parent that neither clips nor scrolls
    const svgInner = el instanceof SVGElement;
    if (!i.out && !svgInner && cs.display !== 'inline' && cs.display !== 'contents' && cs.transform === 'none') {
      const neg = ['marginLeft', 'marginRight', 'marginTop', 'marginBottom'].some((k) => parseFloat(cs[k]) < 0);
      const moved = cs.position === 'relative' && ['left', 'right', 'top', 'bottom'].some((k) => cs[k] !== 'auto' && parseFloat(cs[k]) !== 0);
      let P = el.parentElement;
      while (P && P !== document.body && (get(P).cs.display === 'contents' || get(P).cs.display === 'inline')) P = P.parentElement;
      if (!neg && !moved && P && P !== document.body) {
        const pi = get(P);
        if (pi.r.r - pi.r.l > 0 && pi.r.b - pi.r.t > 0 && pi.cs.transform === 'none') {
          const dx = Math.max(i.r.r - pi.r.r, pi.r.l - i.r.l), dy = Math.max(i.r.b - pi.r.b, pi.r.t - i.r.t);
          if (dx > TOL && pi.cs.overflowX === 'visible' && !scrollerX(el)) add('spill', el, { by: Math.round(dx), axis: 'x', parent: desc(P), parentRect: R(pi.r) });
          else if (dy > TOL + 1 && pi.cs.overflowY === 'visible' && pi.cs.overflowX === 'visible' && (text || control)) add('spill', el, { by: Math.round(dy), axis: 'y', parent: desc(P), parentRect: R(pi.r) });
        }
      }
    }

    if (control && el.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]):not([type=hidden]), textarea, select') && el.clientWidth < 44 && String(el.value || el.getAttribute('placeholder') || '').length > 2) add('squeezed', el, { by: el.clientWidth });
    if (!text && !control && el.tagName !== 'IMG') continue;

    // cut: content cut off by an ancestor that hides overflow (an ellipsis is a designed cut)
    {
      let ell = cs.textOverflow === 'ellipsis' && cs.overflowX !== 'visible';
      if (ell && el.scrollWidth > el.clientWidth + 1 && (control || el.closest(CONTROL + ', label, th, h1, h2, h3, h4'))) add('truncated', el, { titled: !!(el.closest('[title]') || el.closest('[aria-label]')) });
      for (let a = el.parentElement; a && a !== document.body && !ell; a = a.parentElement) {
        const ai = get(a), as = ai.cs;
        if (as.overflowX === 'visible') continue;
        if (as.textOverflow === 'ellipsis') break;
        if (as.overflowX === 'auto' || as.overflowX === 'scroll') break;   // reachable by scrolling
        const d = Math.max(i.r.r - ai.r.r, ai.r.l - i.r.l);
        if (d > TOL) add('cut', el, { by: Math.round(d), other: desc(a), parentRect: R(ai.r) });
        break;
      }
    }

    // overlap candidates
    let rects;
    if (control) rects = [cutBy(i.r, i.clip)];
    else {
      rects = [];
      const range = document.createRange();
      for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) {
        range.selectNodeContents(n);
        const lines = [...range.getClientRects()];
        const chars = [...n.textContent.trim().replace(/\s+/g, '')].length;
        if (chars >= 2 && new Set(lines.map((q) => Math.round(q.top))).size >= chars && cs.writingMode === 'horizontal-tb') add('squeezed', el, { by: Math.round(i.r.r - i.r.l) });
        for (const q of lines) rects.push(cutBy(box(q), i.kids));
      }
    }
    rects = rects.filter(some);
    if (rects.length) content.push({ el, i, rects, control });
  }

  // overlap: same layer, neither inside the other
  for (let a = 0; a < content.length; a++) {
    const A = content[a];
    for (let b = a + 1; b < content.length; b++) {
      const B = content[b];
      if (A.i.layer !== B.i.layer) continue;
      if (A.el.contains(B.el) || B.el.contains(A.el)) continue;
      let hit = null;
      for (const x of A.rects) { for (const y of B.rects) { const w = Math.min(x.r, y.r) - Math.max(x.l, y.l), h = Math.min(x.b, y.b) - Math.max(x.t, y.t); if (w > 2 && h > 2) { hit = [Math.round(w), Math.round(h)]; break; } } if (hit) break; }
      if (hit) add('overlap', A.el, { other: desc(B.el) + ' < ' + where(B.el), otherText: label(B.el), otherRect: R(B.i.r), by: hit });
    }
  }
  return out;
})()`;

/** In the page: every visible, enabled control worth clicking, with a key that finds it again. */
export const CLICKABLES = String.raw`(() => {
  const clsOf = (el) => { const c = typeof el.className === 'string' ? el.className : (el.className && el.className.baseVal) || ''; return c.trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.'); };
  const desc = (el) => el.tagName.toLowerCase() + (clsOf(el) ? '.' + clsOf(el) : '');
  const where = (el) => { const p = []; for (let a = el.parentElement, n = 0; a && a !== document.body && n < 3; a = a.parentElement, n++) p.unshift(desc(a)); return p.join(' > '); };
  const label = (el) => String(el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  const count = new Map();
  const list = [];
  for (const el of document.querySelectorAll('button, summary, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], [aria-expanded], [aria-haspopup]')) {
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (cs.display === 'none' || cs.visibility === 'hidden' || !r.width || !r.height) continue;
    const base = desc(el) + ' < ' + where(el) + ' "' + label(el) + '"';
    const n = count.get(base) || 0; count.set(base, n + 1);
    const key = base + (n ? ' #' + n : '');
    el.setAttribute('data-crawl-key', key);
    list.push({ key, text: label(el), el: desc(el) });
  }
  return list;
})()`;

/** In the page: click the control CLICKABLES tagged with this key. False when it is gone. */
export const clickByKey = (key) => `(() => { for (const el of document.querySelectorAll('[data-crawl-key]')) if (el.getAttribute('data-crawl-key') === ${JSON.stringify(key)}) { el.click(); return true; } return false; })()`;

/** In the page: which screen is showing (so the crawler knows a click left the view). */
export const ROUTE = String.raw`(() => {
  const main = document.querySelector('.main');
  const kid = main && main.firstElementChild;
  const on = document.querySelector('.slist .on, .slist [aria-current="true"]');
  return (kid ? kid.className : '') + ' | ' + (on ? on.textContent.trim().slice(0, 20) : '') + ' | ' + document.querySelectorAll('.scrim').length;
})()`;
