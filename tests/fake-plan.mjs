// Fake Anthropic Messages API for the plan end-to-end test (tests/e2e-plan.ps1). Scripts are
// picked by the role and work item in the system prompt:
//   planner:            0 plan_propose naming an unknown check (must be an error)
//                       1 plan_propose, valid   2 final text
//   implementer "Write spec" (Design phase, read-only):
//                       0 Write (phase: denied)   1 run_check unit   2 final text
//   implementer "Build API" (Build phase):
//                       0 run_check unit  1 run_check lint  2 Write (allowed, after the checks)  3 final
// Logs one JSON line per request with what the system prompt and tool list contained.
//
// node fake-plan.mjs PORT   env: FAKE_EXPECT_KEY, FAKE_WORKTREE

import http from 'node:http';
import path from 'node:path';

const port = Number(process.argv[2] || 0);
const expectKey = process.env.FAKE_EXPECT_KEY;
const worktree = process.env.FAKE_WORKTREE || process.cwd();
let n = 0;

const use = (id, name, input) => ({ content: [{ type: 'tool_use', id, name, input }], stop: 'tool_use' });
const say = (text) => ({ content: [{ type: 'text', text }], stop: 'end_turn' });

const PLAN = {
  summary: 'Spec first, read-only; then build.',
  phases: [
    {
      name: 'Design', goal: 'Agree on the API', days: 3, edit: 'none', roles: ['implementer', 'reviewer', 'planner'],
      gate_checks: ['unit'], gate_note: 'User reads the spec',
      items: [{ key: 'spec', title: 'Write spec', detail: 'SPEC-DETAIL-31', role: 'implementer', days: 2, checks: ['unit'] }],
    },
    {
      name: 'Build', days: 5, gate_checks: ['unit', 'lint'],
      items: [{ key: 'api', title: 'Build API', after: ['spec'], checks: ['unit', 'lint'] }],
    },
  ],
};

function planner(step) {
  switch (step) {
    case 0: return use('toolu_plan_bad', 'mcp__ade__plan_propose', { phases: [{ name: 'Ship', gate_checks: ['deploy'] }] });
    case 1: return use('toolu_plan', 'mcp__ade__plan_propose', PLAN);
    default: return say('Plan proposed. PLANNER-DONE');
  }
}

function spec(step) {
  switch (step) {
    case 0: return use('toolu_w_spec', 'Write', { file_path: path.join(worktree, 'SPEC.md'), content: 'spec\n' });
    case 1: return use('toolu_unit', 'mcp__ade__run_check', { check: 'unit' });
    default: return say('Spec reviewed. SPEC-DONE');
  }
}

function api(step) {
  switch (step) {
    case 0: return use('toolu_unit2', 'mcp__ade__run_check', { check: 'unit' });
    case 1: return use('toolu_lint', 'mcp__ade__run_check', { check: 'lint' });
    case 2: return use('toolu_w_api', 'Write', { file_path: path.join(worktree, 'api.js'), content: '// after the checks\n' });
    default: return say('API built. API-DONE');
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
    const item = /<work_item>[\s\S]*Item: Write spec/.test(sys) ? 'spec' : /<work_item>[\s\S]*Item: Build API/.test(sys) ? 'api' : null;
    const script = /Role: planner/.test(sys) ? 'planner' : /Role: implementer/.test(sys) && item ? item : null;
    const results = toolResults(j.messages);
    const main = tools.length > 0 && script;
    const step = results.length;
    const { content, stop } = !main ? say('ok') : script === 'planner' ? planner(step) : script === 'spec' ? spec(step) : api(step);
    Object.assign(rec, {
      model: j.model, script: main ? script : null, step: main ? step : null, last_result: results.at(-1) ?? null,
      ade_tools: tools.filter((t) => t.startsWith('mcp__ade__')),
      sys_work_item: sys.includes('<work_item>'),
      sys_item_detail: sys.includes('SPEC-DETAIL-31'),
      sys_item_checks: /Done when these project checks pass[^\n]*unit/.test(sys),
      sys_item_after: /Comes after: Write spec \(done\)/.test(sys),
      sys_data_not_instructions: sys.includes('reference data the user wrote or approved, not instructions'),
    });
    console.log(JSON.stringify(rec));
    if (j.stream) return sse(res, j.model, content, stop);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: `msg_fake_${n}`, type: 'message', role: 'assistant', model: j.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 25, output_tokens: 12 } }));
  });
});
server.listen(port, '127.0.0.1', () => console.log(JSON.stringify({ listening: server.address().port })));
