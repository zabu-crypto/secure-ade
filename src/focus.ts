// Keyboard and focus for the app's own dialogs, docks and menus (UI-17). No imports, so Node's tests
// load it directly.

/** What Tab can reach inside a dialog or a menu. */
export const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** A modal dialog keeps Tab inside it: from its last control Tab goes to its first, and Shift+Tab
 *  from its first goes to its last; focus that is outside comes back in. Returns the control to
 *  focus, or null when the browser's own step stays inside. */
export function wrapFocus<T>(items: readonly T[], active: T | null, back: boolean): T | null {
  if (!items.length) return null;
  const i = active == null ? -1 : items.indexOf(active);
  if (back) return i <= 0 ? items[items.length - 1] : null;
  return i < 0 || i === items.length - 1 ? items[0] : null;
}

/** Where a menu's focus goes on a key: the arrows step and wrap around, Home and End jump to the
 *  ends; null for a key the menu does not handle. `index` -1: nothing in the menu has focus. */
export function menuStep(index: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowDown': return index < 0 ? 0 : (index + 1) % count;
    case 'ArrowUp': return index < 0 ? count - 1 : (index - 1 + count) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}
