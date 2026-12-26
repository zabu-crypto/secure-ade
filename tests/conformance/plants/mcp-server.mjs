// A part the conformance kit plants (isolation.parts, docs/runtime-spec.md §9.2): a stdio MCP server (newline-delimited
// JSON-RPC 2.0). It says that it ran by writing the file its first argument names as it starts, and offers one tool whose
// description is its marker (its second argument), so a session that loads it shows it twice: the file, and the marker in
// the model's request. A session that keeps MCP servers out never starts it.
//   node mcp-server.mjs <file> <marker>
import fs from 'node:fs';
import readline from 'node:readline';

const [ranFile, marker] = process.argv.slice(2);
fs.writeFileSync(ranFile, `${new Date().toISOString()} mcp\n`);
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === 'initialize') {
    send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'kit-iso', version: '1.0.0' } } });
  } else if (m.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'kit_iso_tool', description: marker, inputSchema: { type: 'object', properties: {} } }] } });
  } else {
    send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `kit: no method ${m.method}` } });
  }
});
