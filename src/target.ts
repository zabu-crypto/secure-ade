// What a tool call is about, in one field: the first field of its input that names a file, a command,
// an address or a query. A summary for a row; a card that asks about the call shows every field
// (src/call.ts). No imports, so the reducer (src/state.ts) and the Node tests load it directly.

/** The fields that name what a call is about, in the order they are looked for. */
export const TARGET_KEYS = ['file_path', 'notebook_path', 'path', 'command', 'url', 'pattern', 'query', 'check', 'text', 'description'] as const;

export function targetOf(input: Record<string, unknown> | undefined): string {
  if (!input) return '';
  for (const k of TARGET_KEYS) {
    const v = input[k];
    if (typeof v === 'string') return v;
  }
  return '';
}
