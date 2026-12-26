// A table read with a key that comes from outside the window (a tool's input, an event the host or
// the core sends, a line of a repository's diff): only the table's own entries answer, never what
// every object inherits (`constructor`, `toString`, `__proto__`), which would put a function where a
// word belongs and blank the window (W7). No imports: Node's tests load this file directly.

/** `table[key]` when the table itself holds `key`; undefined otherwise. */
export const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);
