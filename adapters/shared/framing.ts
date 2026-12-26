// Host protocol v2 framing (docs/host-protocol-v2.md "Transport and framing"): one UTF-8 JSON object per line,
// ended by LF. Readers split at LF and nowhere else: node:readline also ends a line at a lone CR and at U+2028 and
// U+2029, which JSON carries raw inside strings, so one message (a file name, a diff, the task's own init) would
// arrive as two broken halves (GP-02). Writers escape U+2028 and U+2029, which read back as the same characters.
// No imports: tests load it directly.

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
/** The JSON escapes of U+2028 and U+2029 (a backslash, then the code). */
const ESC_LS = '\\' + 'u2028';
const ESC_PS = '\\' + 'u2029';

/** One message as a line: compact JSON with U+2028 and U+2029 escaped, ended by LF. JSON.stringify already escapes
 *  every character below U+0020, so no CR or LF is ever raw inside it. */
export function encodeLine(msg: unknown): string {
  return JSON.stringify(msg).split(LS).join(ESC_LS).split(PS).join(ESC_PS) + '\n';
}

/** Splits text that arrives in chunks into lines at LF only; blank lines are skipped. `end` hands on what is left
 *  after the last LF. */
export function lineSplitter(onLine: (line: string) => void): { push(chunk: string): void; end(): void } {
  let partial = '';
  return {
    push(chunk: string) {
      const text = partial + chunk;
      let start = 0;
      for (let end = text.indexOf('\n', start); end >= 0; end = text.indexOf('\n', start)) {
        const line = text.slice(start, end);
        start = end + 1;
        if (line.trim()) onLine(line);
      }
      partial = text.slice(start);
    },
    end() {
      if (partial.trim()) onLine(partial);
      partial = '';
    },
  };
}

/** Reads a stream's lines (UTF-8, LF only), then calls `onEnd` once the stream ends. */
export function readLines(stream: NodeJS.ReadableStream & { setEncoding(e: BufferEncoding): unknown }, onLine: (line: string) => void, onEnd: () => void): void {
  const lines = lineSplitter(onLine);
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => lines.push(chunk));
  stream.on('end', () => {
    lines.end();
    onEnd();
  });
}
