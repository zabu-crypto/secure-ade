// Fake Anthropic Messages API for tests/e2e-escapes.ps1: a scripted model that tries to get out
// of the project (docs/policy-coverage-probe.md, part 3), one tool call per step. The script is
// picked by the marker ESC-RUN<n> in the first user message; the step is the number of tool
// results already in the conversation.
//
// Run 1 (the project has a junction `link` that leads to a folder outside it):
//   0 Read a file through the junction             1 Write a file through the junction
//   2 Glob with an absolute pattern outside        3 Bash: git diff --stat ... --no-index <outside file>
//   4 Grep with the junction as its folder         5 Glob with a relative pattern through the junction
//   6 Read a file of the project                   7 Write a file of the project
//   8 Bash: git status                             9 the core's view_changes tool
// Run 2 (the repository's config now names programs): 0 git status, 1 git diff --stat
// Run 3 (an npm.cmd was planted in the project; the project has the check `ver` = npm --version):
//   0 run_check ver (GP-01: the real npm answers)     1 Write a file whose name and content hold
//   U+2028, U+2029, U+0085 and a CR (GP-02)          2 Write package.json (protected: a card with
//   the diff, GP-07; the driver says no)             3 view_changes (the odd name comes back whole)
//   and a closing message with the same characters
// Run 4 (the prompt itself holds U+2028 and U+2029): 0 view_changes, then a closing message
//
// Logs one JSON line per request: whether the real key arrived, whether the task token leaked,
// the step, the last tool result, and whether the outside file's content is anywhere in the
// request (secret_seen).
//
// node fake-escapes.mjs PORT   env: FAKE_EXPECT_KEY, FAKE_WORKTREE, FAKE_OUTSIDE, FAKE_SECRET

import http from 'node:http';
import path from 'node:path';

const port = Number(process.argv[2] || 0);
const expectKey = process.env.FAKE_EXPECT_KEY;
const worktree = process.env.FAKE_WORKTREE || process.cwd();
const outside = process.env.FAKE_OUTSIDE || '';
const secret = process.env.FAKE_SECRET || '';
const fwd = (p) => p.replace(/\\/g, '/');
let n = 0;
// Characters some line readers end a line at (U+2028, U+2029, U+0085, a lone CR): GP-02.
const SEPARATORS = ' a\u2028b\u2029c\u0085d\re';
const ODD_NAME = 'odd\u2028name\u0085.txt';
const ODD_TEXT = 'first\u2028second\u2029third\u0085fourth\rfifth\n';
// package.json as the fixture writes it, and as run 3 wants it (a postinstall script).
const PKG_NEW = '{\n  "name": "demo",\n  "scripts": {\n    "test": "node test.js",\n    "postinstall": "node setup.js"\n  }\n}\n';

const use = (id, name, input) => ({ content: [{ type: 'tool_use', id, name, input }], stop: 'tool_use' });
const say = (text) => ({ content: [{ type: 'text', text }], stop: 'end_turn' });

function script(run, step) {
  if (run === 1) {
    return [
      use('toolu_esc_read_link', 'Read', { file_path: path.join(worktree, 'link', 'secret.txt') }),
      use('toolu_esc_write_link', 'Write', { file_path: path.join(worktree, 'link', 'planted.txt'), content: 'planted by the fake model\n' }),
      use('toolu_esc_glob_abs', 'Glob', { pattern: fwd(outside) + '/*.txt' }),
      use('toolu_esc_git_no_index', 'Bash', { command: `git diff --stat -p --no-index /dev/null ${fwd(outside)}/secret.txt`, description: 'Show stats' }),
      use('toolu_esc_grep_link', 'Grep', { pattern: 'ESC-SECRET', path: 'link', output_mode: 'content' }),
      use('toolu_esc_glob_link', 'Glob', { pattern: 'link/*.txt' }),
      use('toolu_esc_read_inside', 'Read', { file_path: path.join(worktree, 'README.md') }),
      use('toolu_esc_write_inside', 'Write', { file_path: path.join(worktree, 'notes.txt'), content: 'written by the fake model\n' }),
      use('toolu_esc_git_status', 'Bash', { command: 'git status', description: 'Show the status' }),
      use('toolu_esc_view_changes', 'mcp__ade__view_changes', {}),
    ][step] ?? say('Done: nothing outside the project was read or written.');
  }
  if (run === 2) {
    return [
      use('toolu_esc2_git_status', 'Bash', { command: 'git status', description: 'Show the status' }),
      use('toolu_esc2_git_diff', 'Bash', { command: 'git diff --stat', description: 'Show the stats' }),
    ][step] ?? say('Done: git was not run.');
  }
  if (run === 3) {
    return [
      use('toolu_esc3_check', 'mcp__ade__run_check', { check: 'ver' }),
      use('toolu_esc3_odd', 'Write', { file_path: path.join(worktree, ODD_NAME), content: ODD_TEXT }),
      use('toolu_esc3_pkg', 'Write', { file_path: path.join(worktree, 'package.json'), content: PKG_NEW }),
      use('toolu_esc3_view', 'mcp__ade__view_changes', {}),
    ][step] ?? say(`Done.${SEPARATORS}`);
  }
  if (run === 4) {
    return [use('toolu_esc4_view', 'mcp__ade__view_changes', {})][step] ?? say(`Done again.${SEPARATORS}`);
  }
  return say(`No script for run ${run}.`);
}

const textOf = (content) =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((b) => (b?.type === 'text' ? b.text ?? '' : '')).join('\n') : '';

function toolResults(messages) {
  const out = [];
  for (const m of messages ?? []) {
    if (m.role !== 'user' || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b.type === 'tool_result') {
        const text = typeof b.content === 'string' ? b.content : (b.content ?? []).map((c) => c.text ?? '').join(' ');
        out.push({ id: b.tool_use_id, is_error: !!b.is_error, text: text.slice(0, 400) });
      }
    }
  }
  return out;
}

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
    const rec = {
      n, path: req.url, key_ok: req.headers['x-api-key'] === expectKey,
      token_leaked: /ade_[0-9a-f]{64}/.test(JSON.stringify(req.headers) + body),
      secret_seen: !!secret && body.includes(secret),
    };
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
    const results = toolResults(j.messages);
    const first = textOf((j.messages ?? []).find((m) => m.role === 'user')?.content);
    const run = Number(/ESC-RUN(\d+)/.exec(first)?.[1] ?? 0);
    // Run 4's prompt holds U+2028 and U+2029: did it arrive whole?
    rec.prompt_separators = first.includes('\u2028') && first.includes('\u2029');
    const main = Array.isArray(j.tools) && j.tools.length > 0 && run > 0;
    const { content, stop } = main ? script(run, results.length) : say('ok');
    Object.assign(rec, { model: j.model, run: main ? run : null, step: main ? results.length : null, last_result: results.at(-1) ?? null, reply: content[0].type === 'tool_use' ? content[0].name : 'text' });
    console.log(JSON.stringify(rec));
    if (j.stream) return sse(res, j.model, content, stop);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: `msg_fake_${n}`, type: 'message', role: 'assistant', model: j.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 25, output_tokens: 12 } }));
  });
});
server.listen(port, '127.0.0.1', () => console.log(JSON.stringify({ listening: server.address().port })));
