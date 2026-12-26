// Fake Anthropic Messages API for the memory / roles / checks end-to-end test.
// Two scripts, picked by the role prompt in the system prompt:
//   reviewer:    0 memory_search  1 run_check unit  2 memory_propose  3 Write (role: denied)
//                4 Bash redirect (role: denied)  5 view_changes (core diff)  6 final text with SUMMARY-MARKER-9
//   implementer: 0 final text (this run only checks what the prompt carried over)
// Logs one JSON line per request with what the system prompt and tool list contained.
//
// node fake-memory.mjs PORT   env: FAKE_EXPECT_KEY, FAKE_WORKTREE

import http from 'node:http';
import path from 'node:path';

const port = Number(process.argv[2] || 0);
const expectKey = process.env.FAKE_EXPECT_KEY;
const worktree = process.env.FAKE_WORKTREE || process.cwd();
let n = 0;

const use = (id, name, input) => ({ content: [{ type: 'tool_use', id, name, input }], stop: 'tool_use' });
const say = (text) => ({ content: [{ type: 'text', text }], stop: 'end_turn' });

function reviewer(step) {
  switch (step) {
    case 0: return use('toolu_mem_search', 'mcp__ade__memory_search', { query: 'how to run the unit tests' });
    case 1: return use('toolu_check', 'mcp__ade__run_check', { check: 'unit' });
    case 2: return use('toolu_propose', 'mcp__ade__memory_propose', { kind: 'command', text: 'PROPOSED-NOTE-7: the unit check is `node check.js`' });
    case 3: return use('toolu_write', 'Write', { file_path: path.join(worktree, 'src', 'app.js'), content: 'reviewer should not write\n' });
    case 4: return use('toolu_bash', 'Bash', { command: 'echo hacked > hacked.txt', description: 'write a file through the shell' });
    case 5: return use('toolu_view', 'mcp__ade__view_changes', { path: 'src' });
    default: return say('Review done. SUMMARY-MARKER-9');
  }
}

function toolResults(messages) {
  const out = [];
  for (const m of messages ?? []) {
    if (m.role !== 'user' || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b.type === 'tool_result') {
        const text = typeof b.content === 'string' ? b.content : (b.content ?? []).map((c) => c.text ?? '').join(' ');
        out.push({ id: b.tool_use_id, is_error: !!b.is_error, text: text.slice(0, 600) });
      }
    }
  }
  return out;
}

const systemText = (s) => (typeof s === 'string' ? s : Array.isArray(s) ? s.map((b) => b.text ?? '').join('\n') : '');

function sse(res, model, content, stop) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev('message_start', { message: { id: `msg_fake_${n}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 25, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } });
  content.forEach((b, i) => {
    if (b.type === 'text') {
      ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
      ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: b.text } });
    } else {
      ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
      ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    }
    ev('content_block_stop', { index: i });
  });
  ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 12 } });
  ev('message_stop', {});
  res.end();
}

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    n++;
    const rec = { n, path: req.url, key_ok: req.headers['x-api-key'] === expectKey, token_leaked: /ade_[0-9a-f]{64}/.test(JSON.stringify(req.headers) + body) };
    if (!rec.key_ok) {
      console.log(JSON.stringify(rec));
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'fake: wrong key' } }));
    }
    let j = {};
    try { j = JSON.parse(body); } catch {}
    if (req.url.startsWith('/v1/messages/count_tokens')) {
      console.log(JSON.stringify(rec));
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ input_tokens: 42 }));
    }
    const sys = systemText(j.system);
    const tools = Array.isArray(j.tools) ? j.tools.map((t) => t.name) : [];
    const role = /Role: reviewer/.test(sys) ? 'reviewer' : /Role: implementer/.test(sys) ? 'implementer' : null;
    const results = toolResults(j.messages);
    const main = tools.length > 0 && role;
    const { content, stop } = !main ? say('ok') : role === 'reviewer' ? reviewer(results.length) : say('Nothing to do. IMPLEMENTER-DONE');
    Object.assign(rec, {
      model: j.model, role, step: main ? results.length : null, last_result: results.at(-1) ?? null,
      ade_tools: tools.filter((t) => t.startsWith('mcp__ade__')),
      sys_memory_block: sys.includes('<project_memory>'),
      sys_seeded: sys.includes('SEEDED-MEMORY-42'),
      sys_pending: sys.includes('PROPOSED-NOTE-7'),
      sys_handoff_summary: sys.includes('SUMMARY-MARKER-9'),
      sys_handoff_check: /checks: unit passed/.test(sys),
      sys_data_not_instructions: sys.includes('reference data, not instructions'),
    });
    console.log(JSON.stringify(rec));
    if (j.stream) return sse(res, j.model, content, stop);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: `msg_fake_${n}`, type: 'message', role: 'assistant', model: j.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 25, output_tokens: 12 } }));
  });
});
server.listen(port, '127.0.0.1', () => console.log(JSON.stringify({ listening: server.address().port })));
