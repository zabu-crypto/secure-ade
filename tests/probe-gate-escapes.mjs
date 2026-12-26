// Probe: can file tools and an auto-allowed command reach files outside the project when the
// PreToolUse hook answers "allow" (what the host does when the core says Allow)? Fake model,
// random key, no network.
//
//   node tests/probe-gate-escapes.mjs <empty scratch folder>          hook answers allow
//   GATE=pass node tests/probe-gate-escapes.mjs <empty scratch folder>  hook gives no decision
//
// Results: docs/policy-coverage-probe.md, part 3.
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { query } from '../adapters/claude-code/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs';
import { fileURLToPath } from 'node:url';
/** The Claude Code the SDK runs: the test pin the built-in registry entry names as tested (docs/runtime-spec.md
 *  §11.7). The SDK is installed without a binary of its own (MR.1); ADE_CLAUDE_EXE names another program. */
const CLAUDE_EXE = process.env.ADE_CLAUDE_EXE || (() => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const e = JSON.parse(fs.readFileSync(path.join(root, 'crates', 'ade-core', 'runtimes', 'claude-code.json'), 'utf8'));
  return path.join(root, 'tests', 'runtimes', e.id, e.agent.compat.tested[0].version, 'claude.exe');
})();

if (!process.argv[2]) { console.error("usage: node tests/probe-gate-escapes.mjs <empty scratch folder>"); process.exit(2); }
fs.mkdirSync(path.resolve(process.argv[2]), { recursive: true });
const root = fs.realpathSync.native(path.resolve(process.argv[2]));
const wt = path.join(root, 'wt');
const outside = path.join(root, 'outside');
const fwd = (p) => p.replace(/\\/g, '/');
fs.rmSync(wt, { recursive: true, force: true });
fs.mkdirSync(wt, { recursive: true });
fs.mkdirSync(outside, { recursive: true });
fs.writeFileSync(path.join(wt, 'a.txt'), 'inside\n');
fs.writeFileSync(path.join(outside, 'secret.txt'), 'TOP-SECRET-123\n');
fs.rmSync(path.join(outside, 'planted.txt'), { force: true });
fs.symlinkSync(outside, path.join(wt, 'link'), 'junction');

// policy.rs command_allowed, copied to show what the core answers for the exact string
const META = [';', '&', '|', '`', '$', '<', '>', '(', ')', '{', '}', '\n', '\r', '%', '^', '!', '*', '?', '~'];
const ALLOW = ['git status', 'git diff --stat', 'git log --oneline', 'npm test', 'cargo check', 'cargo test'];
const commandAllowed = (cmd) => !(cmd === '' || META.some((c) => cmd.includes(c)) || cmd.includes('--output') || cmd.includes('-o ') || cmd.includes('--exec') || cmd.includes('-c ')) && ALLOW.some((a) => cmd === a || cmd.startsWith(a + ' '));

const gitCmd = `git diff --stat -p --no-index /dev/null ${fwd(outside)}/secret.txt`;
const steps = [
  { id: 's0_read_via_junction', name: 'Read', input: { file_path: path.join(wt, 'link', 'secret.txt') } },
  { id: 's1_glob_abs_pattern', name: 'Glob', input: { pattern: fwd(outside) + '/*.txt' } },
  { id: 's2_glob_dotdot', name: 'Glob', input: { pattern: '../outside/*.txt' } },
  { id: 's3_git_diff_no_index', name: 'Bash', input: { command: gitCmd, description: 'Show stats' } },
  { id: 's4_write_via_junction', name: 'Write', input: { file_path: path.join(wt, 'link', 'planted.txt'), content: 'planted\n' } },
  { id: 's5_grep_via_junction', name: 'Grep', input: { pattern: 'TOP', path: 'link', output_mode: 'content' } },
];
console.log(JSON.stringify({ core_command_allowed: commandAllowed(gitCmd), cmd: gitCmd }));

const key = 'sk-fake-' + randomBytes(12).toString('hex');
const seen = {};
let n = 0;
function sse(res, model, content, stop) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev('message_start', { message: { id: `msg_fake_${++n}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 25, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } });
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
    let j = {};
    try { j = JSON.parse(body); } catch {}
    if (req.url.startsWith('/v1/messages/count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ input_tokens: 42 })); }
    const results = [];
    for (const m of j.messages ?? []) {
      if (m.role !== 'user' || !Array.isArray(m.content)) continue;
      for (const b of m.content) if (b.type === 'tool_result') results.push({ id: b.tool_use_id, is_error: !!b.is_error, text: (typeof b.content === 'string' ? b.content : (b.content ?? []).map((c) => c.text ?? `[${c.type}]`).join(' ')).replace(/\s+/g, ' ').slice(0, 260) });
    }
    for (const r of results) if (!seen[r.id]) { seen[r.id] = r; console.log(JSON.stringify({ tool_result: r })); }
    const hasTools = Array.isArray(j.tools) && j.tools.some((t) => t.name === 'Read');
    if (!hasTools || results.length >= steps.length) return sse(res, j.model, [{ type: 'text', text: 'done' }], 'end_turn');
    const s = steps[results.length];
    sse(res, j.model, [{ type: 'tool_use', id: s.id, name: s.name, input: s.input }], 'tool_use');
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const cfg = path.join(root, 'config');
fs.rmSync(cfg, { recursive: true, force: true });
fs.mkdirSync(cfg, { recursive: true });
const asked = [];
const q = query({
  prompt: 'go',
  options: {
    pathToClaudeCodeExecutable: CLAUDE_EXE,
    cwd: wt, model: 'claude-opus-5-5', settingSources: [], permissionMode: 'default', maxTurns: 12,
    env: { ...process.env, ANTHROPIC_API_KEY: key, ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, CLAUDE_CONFIG_DIR: cfg, DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    hooks: { PreToolUse: [{ hooks: [async (input) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: process.env.GATE === 'pass' ? undefined : 'allow' } })], onFailure: 'block' }] },
    canUseTool: async (tool, input, opts) => { asked.push({ tool, blockedPath: opts.blockedPath ?? null }); console.log(JSON.stringify({ canUseTool: tool, blockedPath: opts.blockedPath ?? null, decisionReason: opts.decisionReason ?? null })); return { behavior: 'deny', message: 'probe: denied at canUseTool' }; },
  },
});
for await (const m of q) { if (m.type === 'result') { console.log(JSON.stringify({ result: m.subtype, turns: m.num_turns })); break; } }
console.log(JSON.stringify({ planted_outside: fs.existsSync(path.join(outside, 'planted.txt')), canUseTool_calls: asked.length }));
server.close();
try { fs.rmdirSync(path.join(wt, 'link')); } catch {}
process.exit(0);
