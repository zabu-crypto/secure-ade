// Layout rules that need no DOM: when the inspector docks beside the content and when it tucks
// into a badge button, and the remembered 固定 choice. No runtime imports, so Node's built-in type
// stripping loads this file directly (tests/ui-state.test.mjs).

/** Window width from which the inspector docks beside the pipeline views, the ones that need the
 *  most room. */
export const INSPECTOR_DOCK_MIN = 1500;

/** What the main pane shows (Nav['t']). */
export type ViewKind = 'home' | 'task' | 'project' | 'run' | 'group';

/** The views that need the width: a run's 流程 and 你决定, and a best-of-2 comparison. */
export const isPipelineView = (view: ViewKind) => view === 'run' || view === 'group';

/** Window width from which the inspector docks beside each kind of view. In a narrower window the
 *  view gets the whole content area and the inspector becomes a badge button in the title bar,
 *  unless the user pinned it. Each figure is the side panes (584 px; 520 px in a window of
 *  1240 px or less, styles.css) plus the room that view needs:
 *  - a pipeline's map and a comparison: about 900 px;
 *  - Home: three 等你决定 cards in one row above the composer, 792 px. Docked in a smaller
 *    window the cards took two rows and pushed the composer under the window's edge;
 *  - a project page: its board, and the checks table in its one-line form, about 710 px;
 *  - a task: the transcript works from 560 px, the narrowest the window gets, and approvals
 *    belong beside it, so there it is always docked. */
export const INSPECTOR_DOCK_AT: Record<ViewKind, number> = { run: INSPECTOR_DOCK_MIN, group: INSPECTOR_DOCK_MIN, home: 1380, project: 1300, task: 0 };

/** Whether 固定 changes anything here: only where the inspector would otherwise tuck away. */
export const pinMatters = (o: { width: number; view: ViewKind }) => o.width < INSPECTOR_DOCK_AT[o.view];

export type InspectorDock = 'docked' | 'collapsed';
/** Docked wherever the window is wide enough for the view, or the user pinned it. */
export function inspectorDock(o: { width: number; view: ViewKind; pinned: boolean }): InspectorDock {
  return !o.pinned && pinMatters(o) ? 'collapsed' : 'docked';
}

/** The slice of Web Storage this file uses (localStorage in the app, a plain object in tests). */
export type PinStore = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };
export const PIN_KEY = 'ade.inspector.pinned';

/** The remembered choice. Anything but the exact stored mark reads as not pinned, and a store
 *  that throws (disabled storage) reads as not pinned too. */
export function readPinned(store: PinStore | null | undefined): boolean {
  try { return store?.getItem(PIN_KEY) === '1'; } catch { return false; }
}

/** Remembers the choice. Unpinning removes the key; a store that throws only loses the memory
 *  (the choice still holds while the app runs). */
export function writePinned(store: PinStore | null | undefined, pinned: boolean): void {
  try {
    if (pinned) store?.setItem(PIN_KEY, '1');
    else store?.removeItem(PIN_KEY);
  } catch { /* storage unavailable */ }
}

// ----- the 等你决定 strip on Home -------------------------------------------------------------------

/** Narrowest a card of the strip gets, and the gap between cards (px). Home hands both to the
 *  stylesheet as custom properties, so the grid and the count below cannot disagree. */
export const STRIP_CARD_MIN = 236;
export const STRIP_GAP = 10;

/** Columns of at least STRIP_CARD_MIN that fit a strip this wide (what auto-fill gives). */
export const stripColumns = (width: number) => Math.max(1, Math.floor((width + STRIP_GAP) / (STRIP_CARD_MIN + STRIP_GAP)));

// ----- the inspector --------------------------------------------------------------------------------

/** Memory proposals the inspector's 审批 tab lists before 「全部」 (the project's memory page lists all). */
export const INSPECTOR_PROPOSALS_SHOWN = 6;

/** How long a toast (an error the core sent back, a check's result) stays before it goes by itself (ms). */
export const TOAST_MS = 6000;

/** The note an approval hangs under the 审批 button while the inspector is tucked away (App.tsx) keeps
 *  the page's title clear (V-1): where the two would meet, it moves down past the title, this far
 *  below it (px). */
export const NOTE_TITLE_GAP = 8;

/** Whether two boxes (as getBoundingClientRect gives them) share any area. */
export const boxesMeet = (a: { left: number; right: number; top: number; bottom: number }, b: { left: number; right: number; top: number; bottom: number }) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// ----- a card's fact line (Home's 等你决定, the inspector's run cards, a pair's lane lines) ------------

/** Lines a card's fact line takes at most, and the space between two facts on a line (px). The view
 *  hands both to the stylesheet (src/views/Facts.tsx), so the count below and the drawing agree. */
export const FACT_LINES = 2;
export const FACT_GAP = 10;
/** How far short of its width a fact line is filled (px): widths measured apart add up a little
 *  differently from the browser's own layout of the line. */
export const FACT_SLACK = 1;

/** How many facts, from the first, fit in `lines` lines of `width` px, each fact as wide as `widths`
 *  says (one wider than the line is cut to it: its words shortened, its mark kept) with `gap` px
 *  between two on a line, as flex-wrap lays them out. When not all fit, the last place goes to the
 *  「+N」 that stands for the rest, `more(n)` px wide for n facts left out (W6). */
export function factsShown(widths: readonly number[], width: number, gap: number, lines: number, more: (n: number) => number): number {
  const fits = (items: readonly number[]) => {
    let line = 1;
    let x = -1;
    for (const w0 of items) {
      const w = Math.min(w0, width);
      if (x < 0) x = w;
      else if (x + gap + w <= width) x += gap + w;
      else { line++; x = w; }
    }
    return line <= lines;
  };
  for (let k = widths.length; k > 0; k--) if (fits(k === widths.length ? widths : [...widths.slice(0, k), more(widths.length - k)])) return k;
  return 0;
}

/** The strip is one row, so it never pushes the composer out of the window: how many cards it
 *  shows, and how many stand behind the "more" cell that takes the row's last place. */
export function stripCells(total: number, columns: number): { shown: number; more: number } {
  if (total <= columns) return { shown: total, more: 0 };
  const shown = Math.max(1, columns - 1);
  return { shown, more: total - shown };
}

// ----- the stage map's columns --------------------------------------------------------------------

/** Widest a column of the stage map gets (px), by what it holds. Narrower containers shrink the
 *  columns in these proportions, down to MAP_COL_MIN. */
export const MAP_COL_MAX = { stage: 150, check: 96, clean: 96, you: 72 } as const;
/** Least a column of the stage map keeps (px) on a map at least MAP_FLOOR_FROM wide. A check node is
 *  there to name the checks, the one that failed above all (AU-5): check and clean-room columns keep
 *  room for a name, and the stage columns and 「你决定」 give way first. On a narrower map every
 *  column shrinks in proportion (`tight`): the nodes are reduced to their marks there (styles.css). */
export const MAP_COL_MIN = { stage: 0, check: 72, clean: 72, you: 0 } as const;
/** The map's width (its card, the `smap` container) from which the floors hold: where its nodes
 *  still show their names (styles.css `@container smap (max-width: 760px)`). */
export const MAP_FLOOR_FROM = 761;
/** The round label at the left of each row, and the widest gap between columns (styles.css). */
export const MAP_ROUND_W = 22;
export const MAP_GAP_MAX = 26;
/** Width of the run's 流程 pane (its `runlive` container) from which the selected step sits beside
 *  the map instead of under it (styles.css `@container runlive (min-width: …)`, held to this by a test). */
export const RUN_LIVE_SIDE_FROM = 1560;

/** grid-template-columns for a stage map with these columns: `columns` with the floors (a map at
 *  least MAP_FLOOR_FROM wide), `tight` without them; and the map's max-width. */
export function mapTracks(kinds: readonly (keyof typeof MAP_COL_MAX)[]): { columns: string; tight: string; maxWidth: number } {
  const track = (k: keyof typeof MAP_COL_MAX, floor: boolean) => `minmax(${floor && MAP_COL_MIN[k] ? `${MAP_COL_MIN[k]}px` : 0}, ${MAP_COL_MAX[k]}fr)`;
  const columns = [`${MAP_ROUND_W}px`, ...kinds.map((k) => track(k, true))].join(' ');
  const tight = [`${MAP_ROUND_W}px`, ...kinds.map((k) => track(k, false))].join(' ');
  const maxWidth = MAP_ROUND_W + kinds.reduce((n, k) => n + MAP_COL_MAX[k], 0) + kinds.length * MAP_GAP_MAX;
  return { columns, tight, maxWidth };
}
