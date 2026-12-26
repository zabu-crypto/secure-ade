// Secure ADE's MCP relay: the stdio MCP server through which an ACP agent reaches the app's tools (docs/runtime-spec.md
// §5.3 "The relay"), on plain JSON-RPC 2.0 (no MCP library). The agent starts it as one of its MCP servers; the relay
// connects to the ACP adapter's named pipe (ADE_RELAY_PIPE), sends the key the adapter gave it (ADE_RELAY_KEY) first,
// and then: answers `initialize` and `ping` itself, passes `tools/list` and `tools/call` to the adapter (which asks
// the core: `app_tool`, or `question` for the question tool) and the answers back, and passes on a call the agent
// gives up (`notifications/cancelled`). Any other request is answered "method not found" (an agent that probes a
// newer MCP revision first, as OpenCode does with `server/discover`, then falls back to `initialize`).
//
// stdout carries MCP only; anything else goes to stderr. The relay ends with its input, or when the adapter's pipe
// closes.

import net from 'node:net';
import { encodeLine, lineSplitter, readLines } from '../shared/framing.ts';

/** The relay's environment, set by the adapter in the server's description. */
export const ENV = { pipe: 'ADE_RELAY_PIPE', key: 'ADE_RELAY_KEY' } as const;
/** The MCP revisions the relay speaks, newest first: it answers `initialize` with the client's when it is one of
 *  these, else with the newest. */
export const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const SERVER_INFO = { name: 'secure-ade', version: '0.1.0' } as const;
/** The methods the adapter answers (the app's tools), and the notification it is told of. */
export const FORWARDED = ['tools/list', 'tools/call'] as const;
export const CANCELLED = 'notifications/cancelled';
/** JSON-RPC's error codes: the relay's for a method it does not serve, the adapter's for a tool it does not have. */
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;

type Id = string | number;
type Message = { jsonrpc?: string; id?: Id | null; method?: string; params?: Record<string, unknown>; result?: unknown; error?: unknown };

/** The answer to `initialize` (MCP's lifecycle): the client's revision when the relay speaks it, tools only. */
export function initializeResult(params: Record<string, unknown> | undefined): object {
  const asked = params?.protocolVersion;
  const protocolVersion = (MCP_VERSIONS as readonly unknown[]).includes(asked) ? asked : MCP_VERSIONS[0];
  return { protocolVersion, capabilities: { tools: {} }, serverInfo: SERVER_INFO };
}

/** What the relay does with one message from the agent: answer it here, pass it to the adapter, or nothing (a
 *  notification). */
export function route(m: Message): { answer: object } | { forward: true } | null {
  if (m.method === 'initialize' && m.id !== undefined) return { answer: { jsonrpc: '2.0', id: m.id, result: initializeResult(m.params) } };
  if (m.method === 'ping' && m.id !== undefined) return { answer: { jsonrpc: '2.0', id: m.id, result: {} } };
  if ((FORWARDED as readonly (string | undefined)[]).includes(m.method) && m.id !== undefined) return { forward: true };
  if (m.method === CANCELLED) return { forward: true };
  if (m.method !== undefined && m.id !== undefined && m.id !== null) return { answer: { jsonrpc: '2.0', id: m.id, error: { code: METHOD_NOT_FOUND, message: `Method not found: ${m.method}` } } };
  return null;
}

function main() {
  const pipe = process.env[ENV.pipe] as string;
  const key = process.env[ENV.key] as string;
  const out = (msg: object) => process.stdout.write(encodeLine(msg));
  // Requests passed to the adapter wait here for its answer; the pipe carries them under the agent's own ids.
  const waiting = new Set<Id>();
  const sock = net.connect(pipe);
  sock.setEncoding('utf8');
  sock.write(encodeLine({ key }));
  const fromAdapter = lineSplitter((line) => {
    const m = JSON.parse(line) as Message;
    if (m.id === undefined || m.id === null || !waiting.delete(m.id)) return;
    out({ jsonrpc: '2.0', ...m });
  });
  sock.on('data', (d: string) => fromAdapter.push(d));
  sock.on('error', (e) => process.stderr.write(`secure-ade relay: the adapter's pipe failed: ${e.message}\n`));
  // The adapter ended: nothing more can be answered.
  sock.on('close', () => process.exit(0));
  readLines(process.stdin, (line) => {
    let m: Message;
    try {
      m = JSON.parse(line);
    } catch {
      process.stderr.write(`secure-ade relay: a line that is not JSON (${line.length} characters)\n`);
      return;
    }
    const r = route(m);
    if (!r) return;
    if ('answer' in r) return void out(r.answer);
    if (m.id !== undefined && m.id !== null) waiting.add(m.id);
    sock.write(encodeLine({ id: m.id, method: m.method, params: m.params ?? {} }));
  }, () => process.exit(0));
}

if (import.meta.main) main();
