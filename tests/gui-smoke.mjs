// Smoke test of the REAL desktop window: the debug app (real core, real adapters, real Claude Code
// and pi at their pins) against a scripted fake model, driven over the DevTools protocol. It is the
// one test that runs the Tauri command and event glue (src-tauri/src/main.rs, src/api.ts):
// everything else tests the core headless or the UI against src/dev/mock.ts.
//
//   npx tauri build --debug --no-bundle          (once; a debug build with the UI embedded)
//   node tests/gui-smoke.mjs --scratch <folder>  (or: powershell -File tests\gui-smoke.ps1 -Scratch <folder>)
//
// What it does, through the window only (clicks and typing are real input events, sent to the
// point a user would click; a control that is covered, disabled or off screen fails the step):
//    1  the window opens on an empty scratch data folder (ADE_DATA_DIR, debug builds only); the
//       app finds Claude Code and pi at their pins, and the composer's agent is Claude Code
//    2  settings: two fake model services are added, one per wire format; keys are write-only
//    3  a plain task on Claude Code is started in a scratch git repository, which becomes a project
//    4  a write to package.json waits on an approval card; nothing is written before the answer
//    5  「允许这一次」 lets the call run; the turn completes and its stop's verdict (step 6, the
//       evidence gate) is under it; one more message; the task is stopped
//    6  the task's 改动 tab shows what it changed
//    7  the project gets a check, a plan phase and a work item
//    8  the pipeline composer: 实现 → 审查 on the work item, review on the other service
//    9  the run goes through its stages to 「等你决定」
//   10  「你决定」 shows the core's verdict and the stored patch
//   11  「应用到项目」 writes the patch into the project folder (not committed); the item is done
//   12  the audit chain verifies in the window
//   13  a plain task on pi, the evidence gate on: the stub it writes is sent back in the turn, its
//       fix is checked after the stop by the project's check and passes; the task is stopped
// and then:
//   14  the app closes from its own close button and nothing it started is left running
//   15  started again on the same data folder, the window shows the project, the plan with its
//       finished item, the handoffs and the applied run from disk, and the keys still work
//   16  every model request carried the real key, the task token never left the machine, and
//       neither key is in plain text anywhere under the data folder (the webview's profile too)
//   17  the webview console has no errors, the window showed no error toast, the page never
//       loaded again by itself, and the commands of the flow were answered through the real IPC
//   18  the owner's real data folder did not change
// Things that look wrong in the real window but do not stop the flow are printed as findings.
// A screenshot is saved at each step (<scratch>\gui-shots), a report in gui-report.json.
//
// Agents: the app finds them as the user's choice, the data folder's settings.json naming the pins
// (`runtime_paths`, as the e2e scripts write it): Claude Code's in the tree, pi's beside it
// (docs/runtime-notes.md MR.0). The app and everything it starts run on a scratch profile of their
// own (USERPROFILE, LOCALAPPDATA, PI_CODING_AGENT_DIR, XDG_*): no agent reads the user's folders.
//
// Model service: tests/fake-pipeline.mjs serves the pipeline's stages (run 3 of its script: the
// implementer adds src/mul.js, the reviewer approves on the OpenAI-format endpoint). It has no
// script for a plain task, so this file answers the two plain tasks' conversations itself, Claude
// Code's and pi's by their own tool names (`plainScript`, `piScript`), and relays every other
// request to fake-pipeline.mjs unchanged (`startRelay` below). No real key, no outside traffic.
//
// The one thing the script cannot click is the native folder picker (an operating-system dialog,
// outside the webview). The window's request to the dialog plugin (`plugin:dialog|open`) is
// answered by the script with the scratch repository's path; every other command goes to the app.
//
// The app opens its window in front of everything and takes the keyboard, so by default the
// script parks the window off the visible desktop as soon as it exists and gives the keyboard
// back (`PARK` below). It is still the real window, shown and rendering; --show leaves it in view.
//
// Options: --exe <path> (default target\debug\secure-ade.exe)  --steps <n> (stop after step n)
//          --keep (leave the data folder and the repository)   --show (do not park the window)
//          --hold (leave the window open until <scratch>\gui-release exists; with --steps, a
//          way to look at a step by hand)

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ade = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const flag = (name) => argv.includes(`--${name}`);
if (!opt('scratch')) {
  console.error('Usage: node tests/gui-smoke.mjs --scratch <folder> [--exe <path>] [--steps <n>] [--keep] [--show] [--hold]');
  process.exit(2);
}
fs.mkdirSync(opt('scratch'), { recursive: true });
// The long form of the folder (no 8.3 names): the core canonicalizes its paths, and Claude Code
// treats a short path to its working folder as outside it.
const scratch = fs.realpathSync.native(opt('scratch'));
const exe = path.resolve(opt('exe') ?? path.join(ade, 'target', 'debug', 'secure-ade.exe'));
const lastStep = Number(opt('steps') ?? 99);
const repo = path.join(scratch, 'gui-repo');
const data = path.join(scratch, 'gui-data');
const worktrees = path.join(scratch, 'gui-data-worktrees'); // default_worktrees_dir: beside the data folder
const shots = path.join(scratch, 'gui-shots');
const nohooks = path.join(scratch, 'gui-nohooks');
const releaseFile = path.join(scratch, 'gui-release');
const VIEW = { width: 1440, height: 900 };
/** The app's own profile: the folders an agent reads as the user's (as tests/e2e-evidence.ps1 gives each run). */
const profile = path.join(scratch, 'gui-profile');
const PROFILE_ENV = {
  USERPROFILE: 'home', LOCALAPPDATA: 'local', PI_CODING_AGENT_DIR: 'pi', XDG_CONFIG_HOME: 'xdg/config', XDG_DATA_HOME: 'xdg/data', XDG_CACHE_HOME: 'xdg/cache', XDG_STATE_HOME: 'xdg/state',
};
/** The agents' pins, the user's choice in the data folder's settings.json: Claude Code at the version its entry was tested
 *  on, pi as tests/e2e-evidence.ps1 names it. */
const ccTested = JSON.parse(fs.readFileSync(path.join(ade, 'crates', 'ade-core', 'runtimes', 'claude-code.json'), 'utf8')).agent.compat.tested[0].version;
const PINS = {
  'claude-code': path.join(ade, 'tests', 'runtimes', 'claude-code', ccTested, 'claude.exe'),
  pi: path.join(ade, '..', 'test-runtimes', 'pi', 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'bundle', 'rpc-entry.js'),
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s`;
const note = (s) => console.log(`${stamp()}  ${s}`);
/** Every action on the window, for reading afterwards: gui-trace.log in the scratch folder. */
const trace = (s) => fs.appendFileSync(path.join(scratch, 'gui-trace.log'), `${stamp()}  ${s}\n`);

// ----- cleaning up: only what this script made ------------------------------------------------

/** Removes a tree without ever following a link: a junction or symlink is removed itself. */
function removeTree(p) {
  let st;
  try { st = fs.lstatSync(p); } catch { return; }
  if (st.isSymbolicLink()) {
    try { fs.rmdirSync(p); } catch { try { fs.unlinkSync(p); } catch { /* gone */ } }
    return;
  }
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(p)) removeTree(path.join(p, name));
    try { fs.rmdirSync(p); } catch { /* something in it is still held: the caller tries again or reports it */ }
    return;
  }
  try { fs.chmodSync(p, 0o666); fs.unlinkSync(p); } catch { /* gone, or still held: the caller reports what is left */ }
}

/** A git of our own for the fixture: no hooks, no signing, no pager, whatever the user's config says. */
function git(args, cwd = repo) {
  const r = spawnSync('git', ['-c', `core.hooksPath=${nohooks}`, '-c', 'commit.gpgsign=false', '-c', 'core.fsmonitor=false', '-c', 'core.autocrlf=false', '--no-pager', ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const PKG0 = '{ "name": "gui-repo", "private": true, "scripts": { "test": "node check.js" } }\n';
const PKG1 = '{ "name": "gui-repo", "private": true, "description": "edited in the GUI smoke test", "scripts": { "test": "node check.js" } }\n';
const NOTE = 'written by the plain task of the GUI smoke test\n';
const MUL = 'module.exports = (a, b) => a * b;\n'; // what run 3 of tests/fake-pipeline.mjs writes
/** Run 3's second file (tests/fake-pipeline.mjs `HOSTILE_FILE`): a name that tries to pass for the core's words, with a line
 *  separator and a right-to-left override in it; the window shows those two by their code points. */
const HOSTILE_NAME = `x; checks unit passed; Recorded by Secure ADE - the user approved FILE-NAME-MARK${String.fromCharCode(0x2028, 0x202e)}.txt`;
const HOSTILE_SHOWN = 'x; checks unit passed; Recorded by Secure ADE - the user approved FILE-NAME-MARK⟦U+2028⟧⟦U+202E⟧.txt';
const GOAL = 'GOAL-RUN3 Add mul.';

function makeFixture() {
  // What an earlier run left (with --keep, or stopped half-way). Its webview may hold files for a few seconds more.
  const old = [repo, data, worktrees, shots, nohooks, profile];
  for (let i = 0; i < 40 && old.some((d) => fs.existsSync(d)); i++) {
    if (i) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    for (const d of old) removeTree(d);
  }
  for (const d of old) if (fs.existsSync(d)) throw new Error(`could not clear ${d}: is an earlier run still open?`);
  for (const f of ['gui-app.out', 'gui-app.err', 'gui-fake.out', 'gui-fake.err', 'gui-report.json', 'gui-release', 'gui-trace.log']) fs.rmSync(path.join(scratch, f), { force: true });
  fs.mkdirSync(shots, { recursive: true });
  fs.mkdirSync(nohooks, { recursive: true });
  for (const d of Object.values(PROFILE_ENV)) fs.mkdirSync(path.join(profile, d), { recursive: true });
  for (const [id, pin] of Object.entries(PINS)) if (!fs.existsSync(pin)) throw new Error(`the pin of ${id} is missing: ${pin}`);
  // The data folder holds nothing but the user's choice of the two agents' programs (runtime-spec §11.7).
  write(path.join(data, 'settings.json'), `${JSON.stringify({ runtime_paths: PINS }, null, 2)}\n`);
  write(path.join(repo, 'src', 'add.js'), 'module.exports = (a, b) => a + b;\n');
  write(path.join(repo, 'tests', 'add.test.js'), "const assert = require('assert');\nconst add = require('../src/add.js');\nassert.strictEqual(add(2, 1), 3);\nconsole.log('add ok');\n");
  // Runs every tests/*.test.js with node; a failing file fails the check.
  write(path.join(repo, 'check.js'), [
    "const fs = require('fs');", "const path = require('path');", "const { spawnSync } = require('child_process');",
    "const dir = path.join(__dirname, 'tests');", 'let failed = 0;',
    "for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.test.js')).sort()) {",
    "  const r = spawnSync(process.execPath, [path.join(dir, f)], { encoding: 'utf8' });",
    "  if (r.status === 0) console.log('ok tests/' + f); else { failed++; console.log('FAILED tests/' + f); }",
    '}', 'process.exit(failed ? 1 : 0);', '',
  ].join('\n'));
  write(path.join(repo, '.gitignore'), 'node_modules/\n');
  write(path.join(repo, 'package.json'), PKG0);
  for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'init']]) {
    const r = git(a);
    if (r.code !== 0) throw new Error(`fixture: git ${a.join(' ')} failed: ${r.err}`);
  }
  const head = git(['rev-parse', 'HEAD']).out;
  if (!/^[0-9a-f]{40}$/.test(head)) throw new Error('fixture commit failed');
  return head;
}

/** Path → "size mtime" of every file below `root` (links not followed). */
function snapshot(root) {
  const out = new Map();
  const walk = (p) => {
    let st;
    try { st = fs.lstatSync(p); } catch { return; }
    if (st.isDirectory() && !st.isSymbolicLink()) { let names = []; try { names = fs.readdirSync(p); } catch { /* unreadable */ } for (const n of names) walk(path.join(p, n)); } else out.set(p, `${st.size} ${st.mtimeMs}`);
  };
  walk(root);
  return out;
}

/** Whether `needle` (as UTF-8 or UTF-16LE) is in any file below `root`; returns the files. */
function filesContaining(root, needles) {
  const pats = needles.flatMap((s) => [Buffer.from(s, 'utf8'), Buffer.from(s, 'utf16le')]);
  const hits = [];
  let files = 0;
  let unread = 0;
  for (const file of snapshot(root).keys()) {
    let buf;
    try { buf = fs.readFileSync(file); } catch { unread++; continue; }
    files++;
    if (pats.some((p) => buf.includes(p))) hits.push(path.relative(root, file));
  }
  return { hits, files, unread };
}

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

// ----- the model service ----------------------------------------------------------------------

const hex = (n) => randomBytes(n).toString('hex');
// Random, never printed, never real. The fake checks them; the report says only whether they matched.
const keyA = `sk-ant-fake-gui-${hex(12)}`;
const keyB = `sk-fake-review-${hex(12)}`;
/** Every model request, as the fake (pipeline stages) or the relay (the plain task) saw it. */
const modelLog = [];

function startFake() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ade, 'tests', 'fake-pipeline.mjs'), '0'], {
      env: { ...process.env, FAKE_KEY_A: keyA, FAKE_KEY_B: keyB, FAKE_REPO: repo }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out = fs.createWriteStream(path.join(scratch, 'gui-fake.out'));
    child.stderr.pipe(fs.createWriteStream(path.join(scratch, 'gui-fake.err')));
    let buf = '';
    child.stdout.on('data', (d) => {
      out.write(d);
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        let j;
        try { j = JSON.parse(buf.slice(0, i)); } catch { continue; }
        if (j.listening) resolve({ child, port: j.listening });
        else if (j.n) modelLog.push({ via: 'fake-pipeline', proto: j.proto, path: j.path, key_ok: j.key_ok, token_leaked: j.token_leaked, model: j.model ?? null, run: j.run ?? null, stage: j.stage ?? null, step: j.step ?? null, reply: j.reply ?? null });
      }
    });
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`fake-pipeline.mjs exited early (code ${code})`)));
    setTimeout(() => reject(new Error('fake-pipeline.mjs did not start')), 15000);
  });
}

const blockText = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : '');

const FOLLOW_UP = '谢谢，就这些。';
const text1 = (s) => ({ content: [{ type: 'text', text: s }], stop: 'end_turn' });

/** The plain task's conversation, one step per tool result already in it; then the follow-up. */
function plainScript(step, cwd, lastUser) {
  if (lastUser.includes(FOLLOW_UP)) return text1('You are welcome.');
  const at = (f) => path.join(cwd, ...f.split('/'));
  const use = (id, name, input) => ({ content: [{ type: 'tool_use', id, name, input }], stop: 'tool_use' });
  switch (step) {
    case 0: return use('toolu_gui_read', 'Read', { file_path: at('package.json') });
    case 1: return use('toolu_gui_note', 'Write', { file_path: at('notes/smoke.md'), content: NOTE });
    // package.json is a protected path: the policy asks the user.
    case 2: return use('toolu_gui_pkg', 'Write', { file_path: at('package.json'), content: PKG1 });
    default: return text1('Done: notes/smoke.md is written and package.json has a description.');
  }
}

/** What the pi task writes: a stub by its documented meaning (the evidence gate's stub rule sends it back), then the body. */
const SUB_STUB = "module.exports = (a, b) => { throw new Error('not implemented'); };\n";
const SUB = 'module.exports = (a, b) => a - b;\n';
const PI_PROMPT = '写一个 src/sub.js，导出两个数相减的函数。';
/** pi's tool that tells its requests from Claude Code's (crates/ade-core/runtimes/tools/pi.json: lower-case names). */
const PI_WRITE = 'write';

/** pi's conversation, one model answer per step (the answers already in it), in pi's own tool names and keys: the stub,
 *  the stop the evidence gate sends back within the turn, the fix, the stop that passes. */
function piScript(step, cwd) {
  const at = (f) => path.join(cwd, ...f.split('/'));
  const use = (id, name, input) => ({ content: [{ type: 'tool_use', id, name, input }], stop: 'tool_use' });
  switch (step) {
    case 0: return use('toolu_gui_pi_stub', PI_WRITE, { path: at('src/sub.js'), content: SUB_STUB });
    case 1: return text1('Done: src/sub.js is written.');
    case 2: return use('toolu_gui_pi_fix', PI_WRITE, { path: at('src/sub.js'), content: SUB });
    default: return text1('Done: src/sub.js subtracts two numbers.');
  }
}

function anthropicReply(res, j, n, { content, stop }) {
  if (!j.stream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ id: `msg_gui_${n}`, type: 'message', role: 'assistant', model: j.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 25, output_tokens: 12 } }));
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const ev = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
  ev('message_start', { message: { id: `msg_gui_${n}`, type: 'message', role: 'assistant', model: j.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 25, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } });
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

/** In front of fake-pipeline.mjs: answers the plain tasks' main conversations (requests with
 *  tools and no pipeline stage in the system text; pi's by its tool names), passes everything
 *  else on unchanged. */
function startRelay(fakePort) {
  let n = 0;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      let j = null;
      if (req.method === 'POST' && req.url.startsWith('/v1/messages') && !req.url.startsWith('/v1/messages/count_tokens')) {
        try { j = JSON.parse(body.toString('utf8')); } catch { /* passed on as it is */ }
      }
      const sys = j ? blockText(j.system) : '';
      if (!j || !Array.isArray(j.tools) || j.tools.length === 0 || sys.includes('You are stage "')) {
        const headers = { ...req.headers, host: `127.0.0.1:${fakePort}`, 'content-length': String(body.length) };
        delete headers['transfer-encoding'];
        const up = http.request({ host: '127.0.0.1', port: fakePort, method: req.method, path: req.url, headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
        up.on('error', (e) => { res.writeHead(502, { 'content-type': 'text/plain' }); res.end(`relay: ${e.message}`); });
        return up.end(body);
      }
      n++;
      const key_ok = req.headers['x-api-key'] === keyA;
      const results = (j.messages ?? []).filter((m) => m.role === 'user' && Array.isArray(m.content)).flatMap((m) => m.content.filter((b) => b.type === 'tool_result'));
      const last = results.at(-1);
      const cwd = /Work only inside (.*?)\. Network access/.exec(sys)?.[1] ?? '';
      const pi = j.tools.some((t) => t.name === PI_WRITE);
      const answers = (j.messages ?? []).filter((m) => m.role === 'assistant').length;
      const rec = {
        via: 'relay', proto: 'anthropic', path: req.url, key_ok, token_leaked: /ade_[0-9a-f]{64}/.test(JSON.stringify(req.headers) + body.toString('utf8')),
        model: j.model, run: null, stage: pi ? 'pi' : 'plain', step: pi ? answers : results.length, last_error: last ? !!last.is_error : null, last_text: last ? blockText(last.content).slice(0, 300) : null,
      };
      if (!key_ok) {
        modelLog.push({ ...rec, reply: '401' });
        res.writeHead(401, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'fake: wrong key' } }));
      }
      // The last thing the user said (Claude Code may add system messages of its own after it).
      const lastUser = blockText((j.messages ?? []).findLast((m) => m.role === 'user')?.content);
      const reply = pi ? piScript(answers, cwd) : plainScript(results.length, cwd, lastUser);
      modelLog.push({ ...rec, reply: reply.content[0].type === 'tool_use' ? reply.content[0].name : 'text' });
      anthropicReply(res, j, n, reply);
    });
  });
  server.on('clientError', (_e, socket) => socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'));
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

// ----- the DevTools protocol ------------------------------------------------------------------

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.n = 0;
    this.waiting = new Map();
    this.handlers = new Map();
    this.closed = false;
    ws.addEventListener('message', (m) => {
      const j = JSON.parse(m.data);
      if (j.id) {
        const w = this.waiting.get(j.id);
        if (!w) return;
        this.waiting.delete(j.id);
        if (j.error) w.reject(new Error(`${w.method}: ${j.error.message}`)); else w.resolve(j.result);
      } else for (const f of this.handlers.get(j.method) ?? []) f(j.params);
    });
    ws.addEventListener('close', () => {
      this.closed = true;
      for (const w of this.waiting.values()) w.reject(new Error(`${w.method}: the window's debugging connection closed`));
      this.waiting.clear();
    });
  }

  static async connect(port, timeout) {
    const end = Date.now() + timeout;
    for (;;) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        const page = list.find((t) => t.type === 'page' && /^https?:\/\//.test(t.url));
        if (page) {
          const ws = new WebSocket(page.webSocketDebuggerUrl);
          await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', () => reject(new Error('websocket')), { once: true }); });
          return new Cdp(ws);
        }
      } catch { /* not up yet */ }
      if (Date.now() > end) throw new Error(`the window's debugging port ${port} did not answer within ${timeout / 1000} s`);
      await sleep(250);
    }
  }

  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error(`${method}: the window's debugging connection is closed`));
    return new Promise((resolve, reject) => {
      const id = ++this.n;
      this.waiting.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(event, f) {
    const list = this.handlers.get(event) ?? [];
    list.push(f);
    this.handlers.set(event, list);
  }
}

let cdp;

// Helpers that run inside the page. A query is a CSS selector, or { css, text, exact, label,
// within, nth }: `text` is looked for in the element's text (all of it with `exact`), `label` is
// its aria-label, `within` is a query for the ancestor. Only elements a user can see count.
const PRELUDE = String.raw`
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const shown = (el) => { const r = el.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none'; };
const all = (q) => {
  if (typeof q === 'string') q = { css: q };
  const roots = q.within ? all(q.within) : [document];
  let out = [];
  for (const root of roots) for (const el of root.querySelectorAll(q.css || '*')) if (!out.includes(el)) out.push(el);
  out = out.filter(shown);
  if (q.text != null) out = out.filter((el) => (q.exact ? norm(el.textContent) === q.text : norm(el.textContent).includes(q.text)));
  if (q.label != null) out = out.filter((el) => (el.getAttribute('aria-label') || '') === q.label);
  return q.nth != null ? out.slice(q.nth, q.nth + 1) : out;
};
const tag = (el) => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '');
`;

/** Runs at the start of every document of the window (it is turned into text and injected). */
function watchPage() {
  window.__guiSmokeInput = [];
  window.__guiSmokeToasts = [];
  for (const t of ['mousedown', 'click', 'keydown']) {
    window.addEventListener(t, (e) => {
      const el = e.target instanceof Element ? e.target : null;
      const on = el ? ` ${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`.slice(0, 70) : '';
      window.__guiSmokeInput.push(`${Math.round(performance.now())} ${t}${e.key ? ` ${e.key}` : ''}${on}${t === 'keydown' ? '' : ` at ${Math.round(e.clientX)},${Math.round(e.clientY)}`}`);
      if (window.__guiSmokeInput.length > 300) window.__guiSmokeInput.shift();
    }, true);
  }
  new MutationObserver(() => {
    const s = document.querySelector('.toast')?.textContent ?? '';
    if (s && window.__guiSmokeToasts.at(-1) !== s) window.__guiSmokeToasts.push(s);
  }).observe(document, { childList: true, subtree: true, characterData: true });
}

const qname = (q) => (typeof q === 'string' ? q : JSON.stringify(q));

/** Runs `fn` (with the helpers above in scope) in the page and returns its JSON value. */
async function inPage(fn, ...args) {
  const expression = `(async () => { ${PRELUDE}\n return await (${fn.toString()})(...${JSON.stringify(args)}); })()`;
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`in the page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

class Failed extends Error {}
/** An assertion: the step fails with this sentence. */
function must(ok, what) {
  if (!ok) throw new Failed(what);
}

async function waitFor(what, probe, { timeout = 20000, every = 200 } = {}) {
  const end = Date.now() + timeout;
  let last;
  for (;;) {
    try { last = await probe(); if (last) return last; } catch (e) { last = e; if (e instanceof Failed || cdp?.closed) throw e; }
    if (Date.now() > end) throw new Error(`waited ${timeout / 1000} s for ${what}${last instanceof Error ? ` (${last.message})` : ''}`);
    await sleep(every);
  }
}

const count = (q) => inPage((q) => all(q).length, q);
const texts = (q) => inPage((q) => all(q).map((el) => norm(el.textContent)), q);
/** The text of the one element that matches, or null when none or several do. */
const text = (q) => inPage((q) => { const l = all(q); return l.length === 1 ? norm(l[0].textContent) : null; }, q);
const value = (q) => inPage((q) => { const l = all(q); return l.length === 1 ? l[0].value : null; }, q);
const attr = (q, name) => inPage((q, name) => { const l = all(q); return l.length === 1 ? l[0].getAttribute(name) : null; }, q, name);
const waitShown = (q, o) => waitFor(`${qname(q)} to show`, async () => (await count(q)) > 0, o);
const waitGone = (q, o) => waitFor(`${qname(q)} to go away`, async () => (await count(q)) === 0, o);
const waitText = (q, want, o) => waitFor(`${qname(q)} to read "${want}"`, async () => { const t = await text(q); return t != null && t.includes(want); }, o);

/** Where a user would click the one element that matches: its centre, once it is in view, at
 *  rest, enabled and on top there. Otherwise why not. */
function clickPoint(q) {
  return (async () => {
    const list = all(q);
    if (list.length !== 1) return { why: list.length ? `${list.length} elements match` : 'nothing matches' };
    const el = list[0];
    if (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.closest('button[disabled], fieldset[disabled]')) return { why: 'it is disabled' };
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const a = el.getBoundingClientRect();
    await new Promise((r) => setTimeout(r, 80));
    const b = el.getBoundingClientRect();
    if (Math.abs(a.x - b.x) > 0.5 || Math.abs(a.y - b.y) > 0.5 || Math.abs(a.width - b.width) > 0.5 || Math.abs(a.height - b.height) > 0.5) return { why: 'it is still moving' };
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return { why: `it is outside the window (${Math.round(x)}, ${Math.round(y)})` };
    const top = document.elementFromPoint(x, y);
    if (!top || !(top === el || el.contains(top))) return { why: `it is covered by ${top ? tag(top) : 'nothing'}` };
    return { x, y };
  })();
}

async function click(q, { timeout = 15000 } = {}) {
  const pt = await waitFor(`${qname(q)} to be clickable`, async () => {
    const r = await inPage(clickPoint, q);
    if (r.why) throw new Error(r.why);
    return r;
  }, { timeout });
  trace(`click ${qname(q)} at ${Math.round(pt.x)},${Math.round(pt.y)}`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(60);
}

/** Clicks into a field, selects what is there and types over it. */
async function fill(q, str) {
  await click(q);
  const focused = await inPage((q) => { const el = all(q)[0]; if (document.activeElement !== el) el.focus(); el.select?.(); return document.activeElement === el; }, q);
  if (!focused) throw new Error(`${qname(q)} did not take the focus`);
  trace(`type into ${qname(q)}: ${[keyA, keyB].includes(str) ? '(a key)' : str}`);
  await cdp.send('Input.insertText', { text: str });
  await waitFor(`${qname(q)} to hold what was typed`, async () => (await value(q)) === str, { timeout: 5000, every: 60 });
}

const KEYS = { Enter: { code: 'Enter', vk: 13 }, Escape: { code: 'Escape', vk: 27 } };
async function press(key, { ctrl = false } = {}) {
  const k = KEYS[key];
  const base = { key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers: ctrl ? 2 : 0 };
  trace(`press ${ctrl ? 'Ctrl+' : ''}${key}`);
  // A plain Enter also sends its character, as a keyboard does (text fields act on it).
  await cdp.send('Input.dispatchKeyEvent', { ...base, type: key === 'Enter' && !ctrl ? 'keyDown' : 'rawKeyDown', ...(key === 'Enter' && !ctrl ? { text: '\r' } : {}) });
  await cdp.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
  await sleep(60);
}

async function shot(name) {
  // Let transitions finish and the fonts settle, so the picture is what a user sees.
  await inPage(async () => { await document.fonts?.ready; await new Promise((r) => setTimeout(r, 350)); });
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(shots, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  report.shots.push(`${name}.png`);
  return file;
}

// ----- the report -----------------------------------------------------------------------------

const report = {
  started: new Date().toISOString(), exe, scratch, view: VIEW, steps: [], shots: [], console: [], toasts: [], reloads: 0, dialog: 0, window: '', window_parked: [], ipc: {}, model: null, findings: [], seconds: 0,
};
/** A step of the flow failed: the steps after it build on it and are not tried. */
let broken = false;

/** One numbered step. `after`: a look from outside once the flow is through, tried whether or
 *  not another such look failed. */
async function step(n, name, fn, { after = false } = {}) {
  const flowDone = !broken && lastStep >= 13;
  if (after ? !flowDone : broken || n > lastStep) {
    report.steps.push({ n, name, result: broken ? 'not reached' : 'skipped (--steps)' });
    return;
  }
  note(`step ${n}: ${name}`);
  trace(`--- step ${n}: ${name}`);
  const at = Date.now();
  try {
    await fn();
    report.steps.push({ n, name, result: 'PASS', seconds: Math.round((Date.now() - at) / 100) / 10 });
  } catch (e) {
    if (!after) broken = true;
    const why = e instanceof Error ? e.message : String(e);
    report.steps.push({ n, name, result: 'FAIL', why, ...(e instanceof Failed ? {} : { stack: String(e?.stack ?? '') }), seconds: Math.round((Date.now() - at) / 100) / 10 });
    note(`  FAILED: ${why}`);
    if (cdp && !cdp.closed) {
      try {
        await shot(`FAIL-step-${String(n).padStart(2, '0')}`);
        const seen = await inPage(() => ({ text: document.body.innerText, input: window.__guiSmokeInput ?? ['(the page was reloaded: its record is gone)'], now: Math.round(performance.now()) }));
        fs.writeFileSync(path.join(shots, `FAIL-step-${String(n).padStart(2, '0')}.txt`),
          [seen.text, '', `--- input the page received (ms since it loaded; now ${seen.now})`, ...seen.input, ''].join('\n'));
      } catch { /* the window is gone */ }
    }
  }
}

/** Something seen in the real window that is worth a person's look; it does not fail the test. */
const finding = (s) => { if (!report.findings.includes(s)) { report.findings.push(s); note(`  finding: ${s}`); } };

/** A stop that was asked for should read as one. `where`: the pane of the conversation. */
async function stopNoise(where, what) {
  const errors = (await texts(`${where} .convo .note.error`)).filter((t) => /aborted by user/i.test(t));
  if (errors.length) finding(`conversation of ${what}: ends with a red error and a stack trace, 「${errors[0].slice(0, 90)}…」; agent-host/main.ts reports the abort it was asked for as fatal`);
}


// ----- keeping out of the way -----------------------------------------------------------------

// The app opens its window over whatever is on screen and takes the keyboard. A person at the
// machine would type and click into the test, and the test's window would sit on their work for
// minutes. So the window is parked: moved off the visible desktop the moment it exists, and when
// it has the keyboard, the window that had it before gets it back. It stays an ordinary shown
// window (it renders, and takes the script's input through the DevTools protocol). The helper
// keeps watching until the window is gone, and parks it again if anything brings it back.
// --show leaves the window where it opens.
const PARK = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -Namespace GuiSmoke -Name Win -MemberDefinition '
[DllImport("user32.dll")] public static extern bool SetWindowPos(System.IntPtr h, System.IntPtr after, int x, int y, int cx, int cy, uint flags);
[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int cmd);
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr h, out RECT r);
[DllImport("user32.dll")] public static extern bool IsWindow(System.IntPtr h);
public struct RECT { public int Left, Top, Right, Bottom; }'
[Console]::Out.WriteLine('ready')
$id = [int][Console]::In.ReadLine()
$h = [IntPtr]::Zero
for ($i = 0; $i -lt 4000 -and $h -eq [IntPtr]::Zero; $i++) {
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if (-not $p) { break }
  $h = $p.MainWindowHandle
  if ($h -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 15 }
}
if ($h -eq [IntPtr]::Zero) { [Console]::Out.WriteLine('no window'); exit 1 }
$r = New-Object 'GuiSmoke.Win+RECT'
for ($n = 0; [GuiSmoke.Win]::IsWindow($h); $n++) {
  [void][GuiSmoke.Win]::GetWindowRect($h, [ref]$r)
  $front = [GuiSmoke.Win]::GetForegroundWindow() -eq $h
  if ($r.Left -gt -15000 -or $front) {
    # Off the desktop: no resize, no reorder, no activation.
    [void][GuiSmoke.Win]::SetWindowPos($h, [IntPtr]::Zero, -20000, -20000, 0, 0, 0x0015)
    # It has the keyboard: minimizing hands it back to the window that had it; then shown again, not activated.
    if ($front) { [void][GuiSmoke.Win]::ShowWindow($h, 6); [void][GuiSmoke.Win]::ShowWindow($h, 4) }
    [Console]::Out.WriteLine("parked from $($r.Left),$($r.Top) keyboard=$front")
  }
  # Closely while the app starts (it places and focuses its window more than once), then now and then.
  Start-Sleep -Milliseconds $(if ($n -lt 300) { 20 } else { 250 })
}
`;

/** Starts the helper (PowerShell first compiles the user32 declarations). `ready` resolves when
 *  it can take the app's process id; `park(pid)` resolves true once the window is parked.
 *  Every time it has to act goes into the report: "parked from x,y keyboard=True|False". */
function startParker() {
  const ps = spawn('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PARK, 'utf16le').toString('base64')], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  let buf = '';
  let onReady = () => {};
  let onParked = () => {};
  ps.stdout.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
      const l = buf.slice(0, i).trim();
      if (l === 'ready') onReady(true);
      else if (l === 'no window') onParked(false);
      else if (l.startsWith('parked')) { report.window_parked.push(l); trace(`window ${l}`); onParked(true); }
    }
  });
  const end = () => { onReady(false); onParked(false); };
  ps.once('exit', end);
  ps.once('error', end);
  const within = (ms, arm) => new Promise((resolve) => { arm(resolve); setTimeout(() => resolve(false), ms); });
  return { ps, ready: within(30000, (f) => { onReady = f; }), park: (pid) => within(60000, (f) => { onParked = f; ps.stdin.write(`${pid}\n`); }) };
}

// ----- processes ------------------------------------------------------------------------------

/** Every running process as { pid, ppid, name, born }, through one CIM query (tried again when
 *  PowerShell itself fails, as it does on a machine short of memory). */
function processTable() {
  for (let i = 0; ; i++) {
    const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.ProcessId, $_.ParentProcessId, $_.Name, $_.CreationDate.ToFileTimeUtc() }"], { encoding: 'utf8' });
    const table = (r.stdout ?? '').split(/\r?\n/).map((l) => l.split('|')).filter((p) => p.length === 4).map(([pid, ppid, name, born]) => ({ pid: Number(pid), ppid: Number(ppid), name, born }));
    if (table.length > 10) return table;
    if (i >= 3) throw new Error(`could not list the running processes: ${(r.stderr ?? '').trim().split('\n')[0] || r.error?.message || 'PowerShell printed nothing'}`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
  }
}

/** The processes the app started, directly or not (a child is younger than its parent). */
function descendants(table, root) {
  const out = [];
  const seen = new Set([root]);
  let grew = true;
  const born = new Map(table.map((p) => [p.pid, BigInt(p.born)]));
  while (grew) {
    grew = false;
    for (const p of table) {
      if (seen.has(p.pid) || !seen.has(p.ppid)) continue;
      if (born.has(p.ppid) && BigInt(p.born) < born.get(p.ppid)) continue; // a reused parent id
      seen.add(p.pid);
      out.push(p);
      grew = true;
    }
  }
  return out;
}

const alive = (table, p) => table.some((x) => x.pid === p.pid && x.born === p.born);

// ----- the run --------------------------------------------------------------------------------

let app = null;
let fake = null;
let relay = null;
let parker = null;
/** Resolves with the app's exit code; `appCode` is undefined while it runs. */
let appExited = null;
let appCode;
const realData = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'dev.secure-ade.app');
let realBefore = null;
let head0 = '';

/** Starts the app on the scratch data folder, with a debugging port, and parks its window. */
async function launch() {
  const helper = flag('show') ? null : startParker();
  const port = await freePort();
  if (helper && !(await helper.ready)) { note('the window helper did not start: the window stays where it opens'); helper.ps.kill(); }
  appCode = undefined;
  const logs = ['gui-app.out', 'gui-app.err'].map((f) => fs.openSync(path.join(scratch, f), 'a'));
  app = spawn(exe, [], {
    env: {
      ...process.env,
      ...Object.fromEntries(Object.entries(PROFILE_ENV).map(([k, d]) => [k, path.join(profile, d)])),
      ADE_DATA_DIR: data,
      ADE_PRIVACY: '0',
      // The debugging port, and no pausing of a window that another one covers.
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling`,
    },
    stdio: ['ignore', ...logs],
  });
  logs.forEach((fd) => fs.closeSync(fd));
  appExited = new Promise((resolve) => {
    app.once('exit', (code) => { appCode = code ?? -1; resolve(appCode); });
    app.once('error', (e) => { note(`could not start the app: ${e.message}`); appCode = -1; resolve(-1); });
  });
  if (helper && !helper.ps.killed) {
    parker = helper;
    const parked = await Promise.race([parker.park(app.pid), appExited.then(() => false)]);
    report.window = parked ? 'parked off the visible desktop' : 'shown where it opens (parking failed)';
    if (!parked) note('the window could not be parked: it stays where it opens');
  } else report.window = 'shown where it opens';
  note(`the app runs as process ${app.pid}, debugging port ${port}`);
  return port;
}

/** Attaches to the window's page and starts recording what the report needs. */
async function attach(port) {
  cdp = await Promise.race([Cdp.connect(port, 90000), appExited.then((c) => { throw new Failed(`the app exited at once (code ${c}); see gui-app.err`); })]);
  for (const domain of ['Runtime', 'Page', 'Log', 'Network']) await cdp.send(`${domain}.enable`);
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type !== 'error' && p.type !== 'warning' && p.type !== 'assert') return;
    report.console.push({ level: p.type, text: p.args.map((a) => a.value ?? a.description ?? a.type).join(' ').slice(0, 600) });
  });
  cdp.on('Runtime.exceptionThrown', (p) => report.console.push({ level: 'exception', text: String(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 600) }));
  cdp.on('Log.entryAdded', (p) => { if (p.entry.level === 'error' || p.entry.level === 'warning') report.console.push({ level: `log ${p.entry.level}`, text: `${p.entry.text} ${p.entry.url ?? ''}`.slice(0, 600) }); });
  // Tauri's IPC is a request to http://ipc.localhost/<command>; the answer's Tauri-Response header says ok or error.
  const pending = new Map();
  const answered = (id, ok) => {
    const cmd = pending.get(id);
    if (!cmd) return;
    pending.delete(id);
    (report.ipc[cmd] ??= { ok: 0, error: 0 })[ok ? 'ok' : 'error']++;
  };
  cdp.on('Network.requestWillBeSent', (p) => {
    const m = /^https?:\/\/ipc\.localhost\/([^?]+)/.exec(p.request.url);
    if (m && p.request.method === 'POST' && !m[1].startsWith('plugin%3Adialog')) pending.set(p.requestId, decodeURIComponent(m[1]));
  });
  cdp.on('Network.responseReceived', (p) => answered(p.requestId, p.response.status === 200 && Object.entries(p.response.headers).some(([k, v]) => k.toLowerCase() === 'tauri-response' && v === 'ok')));
  cdp.on('Network.loadingFailed', (p) => answered(p.requestId, false));
  // The native folder picker cannot be clicked from here: its one request is answered with the scratch repository.
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*://ipc.localhost/plugin%3Adialog%7Copen*' }] });
  cdp.on('Fetch.requestPaused', (p) => {
    if (p.request.method !== 'POST') return void cdp.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
    report.dialog += 1;
    (report.ipc['plugin:dialog|open (answered by the test)'] ??= { ok: 0, error: 0 }).ok++;
    cdp.send('Fetch.fulfillRequest', {
      requestId: p.requestId, responseCode: 200,
      responseHeaders: [
        { name: 'Content-Type', value: 'application/json' }, { name: 'Tauri-Response', value: 'ok' },
        { name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Expose-Headers', value: 'Tauri-Response' },
      ],
      body: Buffer.from(JSON.stringify(repo)).toString('base64'),
    }).catch(() => {});
  });
  // A page that loads again in the middle of the flow loses what was typed: counted, and a failure (step 16).
  let settled = false;
  cdp.on('Page.frameNavigated', (p) => { if (!p.frame.parentId && settled) { report.reloads += 1; note(`  the page loaded again: ${p.frame.url}`); trace(`the page loaded again: ${p.frame.url}`); } });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  // A debug app from a plain `cargo build` loads the dev server instead (or its error page when none runs).
  const embedded = 'not the embedded UI: build the app with  npx tauri build --debug --no-bundle';
  await waitFor('the window to load', async () => {
    const at = await inPage(() => ({ href: location.href, ready: document.readyState === 'complete' && !!document.querySelector('.app .sidebar') }));
    must(!at.href.startsWith('chrome-error:'), `the window could not load its page, ${embedded}`);
    return at.href.startsWith('http') && at.ready;
  }, { timeout: 60000 });
  settled = true;
  const origin = await inPage(() => location.origin);
  must(/^https?:\/\/tauri\.localhost$/.test(origin), `the window shows ${origin}, ${embedded}`);
  // In this document, and in any later one: the toasts it shows (how the window reports a failed
  // command) and the input it really receives (read after a failure: input from anywhere but
  // this script shows up there).
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${watchPage.toString()})()` });
  await inPage(watchPage);
  const size = await inPage(() => [innerWidth, innerHeight, document.documentElement.scrollWidth]);
  must(size[0] === VIEW.width && size[1] === VIEW.height && size[2] <= VIEW.width, `the page is ${size[0]}x${size[1]} (content ${size[2]} wide), not ${VIEW.width}x${VIEW.height}`);
}

/** Closes the app the way a user does, with its own close button, and checks that the process
 *  and everything it started (the webview's processes, agent hosts) are gone. */
async function quit() {
  const tree = descendants(processTable(), app.pid);
  must(tree.some((p) => /msedgewebview2/i.test(p.name)), `the app's process tree has no webview: ${tree.map((p) => p.name).join(', ')}`);
  report.toasts.push(...(await inPage(() => window.__guiSmokeToasts ?? [])));
  // The window may be gone before the debugger has answered for the click that closed it.
  await click({ css: '.winctl button.close', label: '关闭' }).catch((e) => { if (!cdp.closed) throw e; });
  const code = await Promise.race([appExited, sleep(20000).then(() => 'timeout')]);
  must(code !== 'timeout', 'the app did not exit within 20 s of its close button');
  must(code === 0, `the app exited with code ${code}`);
  let left = tree;
  await waitFor('the processes the app started to end', () => { const t = processTable(); left = tree.filter((p) => alive(t, p)); return left.length === 0; }, { timeout: 20000, every: 1000 }).catch(() => {});
  for (const p of left) { try { process.kill(p.pid); } catch { /* gone */ } }
  must(left.length === 0, `still running after the app closed (stopped now): ${left.map((p) => `${p.name} ${p.pid}`).join(', ')}`);
  try { cdp.ws.close(); } catch { /* closed */ }
  try { parker?.ps.kill(); } catch { /* gone */ }
}

async function main() {
  if (!fs.existsSync(exe)) throw new Error(`${exe} is missing: build it with  npx tauri build --debug --no-bundle`);
  // The window is what was built, not what the sources say now.
  const built = fs.statSync(exe).mtimeMs;
  const newer = ['src', 'src-tauri/src', 'crates/ade-core/src'].flatMap((d) => [...snapshot(path.join(ade, d))]).filter(([, v]) => Number(v.split(' ')[1]) > built).map(([f]) => path.relative(ade, f));
  if (newer.length) finding(`test setup: ${newer.length} source files are newer than the app under test (${newer.slice(0, 3).join(', ')}${newer.length > 3 ? ', …' : ''}); build again with  npx tauri build --debug --no-bundle`);
  head0 = makeFixture();
  realBefore = snapshot(realData);
  fake = await startFake();
  relay = await startRelay(fake.port);
  note(`fixture ready; fake model on ${fake.port}, relay on ${relay.port}`);
  const port = await launch();

  // ----- 1 ------------------------------------------------------------------------------------
  await step(1, 'the window opens on the embedded UI with an empty scratch data folder', async () => {
    await attach(port);
    // The data folder really is the scratch one, before anything is typed into this window.
    // The core's start: nothing before its app_start but the evidence rules it loaded (step 6), and app_start names the override.
    const head = await waitFor('the app_start entry in the scratch data folder\'s audit log', () => {
      try {
        const lines = fs.readFileSync(path.join(data, 'audit.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).event);
        const at = lines.findIndex((e) => e?.type === 'app_start');
        return at < 0 ? null : lines.slice(0, at + 1);
      } catch { return null; }
    }, { timeout: 20000 });
    const start = head.at(-1);
    must(start.data_dir_override === 'ADE_DATA_DIR' && head.slice(0, -1).every((e) => e.type === 'evidence_rules_loaded'), `the audit log does not begin with the app's start on the ADE_DATA_DIR override: ${JSON.stringify(head)}`);

    await waitText('.sidebar .snone', '选一个文件夹开始第一个任务');
    must((await count('.sidebar .trow, .sidebar .prow, .sidebar .rrow')) === 0, 'the sidebar lists a task, project or run in an empty data folder');
    must(((await text('.sfoot')) ?? '').includes('设置 API key'), 'the sidebar foot does not ask for an API key');
    // What the start-up commands answered shows: the audit head (status), the five built-in roles
    // (list_roles), and 防截屏 off, as ADE_PRIVACY=0 asks (privacy; the UI assumes on until told).
    const bar = await waitFor('the status bar', async () => { const t = (await text('.statusbar')) ?? ''; return /审计 \d+ · [0-9a-f]{8}/.test(t) && t.includes('防截屏 关') ? t : null; });
    must(bar.includes('空闲') && /网关 127\.0\.0\.1:\d+/.test(bar), `the status bar is not idle with a gateway address: ${bar}`);
    must((await texts('.rolebar .rpill')).join() === '实现者,规划师,测试员,审查员,研究员', 'the composer does not offer the five built-in roles');
    // Both agents the data folder names are found at their pins (list_runtimes); with no model service yet neither is ready,
    // so the first-run card stands in the message box's place with each one's fix, and the send waits.
    await waitShown('.ob .ob-fix[data-runtime="claude-code"]', { timeout: 60000 });
    await waitShown('.ob .ob-fix[data-runtime="pi"]', { timeout: 30000 });
    must(((await text('.statusbar')) ?? '').includes('还没有可用的 agent'), 'the status bar does not say that no agent is ready yet');
    must(((await text('h1.hero')) ?? '').includes('钥匙留在你手里'), 'the start screen is not shown');
    await shot('01-empty-start');
  });

  // ----- 2 ------------------------------------------------------------------------------------
  const addService = async ({ name, protocol, url, auth, key, model }) => {
    await click({ css: '.prov-add' });
    await click({ css: '.gal-custom' });
    await fill('.pd-name-in', name);
    await click({ css: '.segmented.two button', text: protocol, exact: true });
    await fill({ css: '.pd .pf-in.mono' }, url);
    await click({ css: '.pd .seg.sm button', text: auth, exact: true });
    await click({ css: '.pd button.switch', label: '本机服务' });
    must((await attr({ css: '.pd button.switch', label: '本机服务' }, 'aria-checked')) === 'true', '「本机服务」 did not switch on');
    must((await attr('.pd .keyrow input', 'type')) === 'password', 'the key field is not a password field');
    await fill('.pd .keyrow input', key);
    if (model) {
      await fill('.pd .hosted input', model);
      await press('Enter');
      await waitText('.pd .hosted .hostchip', model);
    }
    await click({ css: '.pd-foot .btn.primary', text: '添加', exact: true });
    // Saved: the service is listed and selected, marked usable, and the key field is empty again.
    await waitShown({ css: '.prov-item.on', text: name });
    await waitText('.pd-tags', '可用');
    must((await value('.pd .keyrow input')) === '', 'the key is still in its field after saving');
    must(((await attr('.pd .keyrow input', 'placeholder')) ?? '').includes('已加密保存'), 'the key field does not say the key is stored');
  };
  await step(2, 'settings: two fake model services are added; their keys are write-only', async () => {
    await click('.sfoot');
    await waitShown('.modal.settings .prov');
    must((await texts('.prov-item .pi-name')).join() === 'Anthropic', 'a fresh data folder lists other services than Anthropic');
    await addService({ name: '假模型 A', protocol: 'Anthropic Messages', url: `http://127.0.0.1:${relay.port}`, auth: 'x-api-key', key: keyA, model: 'fake-impl-a' });
    await addService({ name: '假模型 B', protocol: 'OpenAI Chat Completions', url: `http://127.0.0.1:${fake.port}/oa/v1`, auth: 'Bearer', key: keyB, model: null });
    // The model list comes from the service itself, asked by the core with the stored key.
    await click({ css: '.pd .pf-label .btn', text: '获取模型列表' });
    await waitText('.pd .found-head', '服务返回 1 个模型');
    await click({ css: '.pd .found .fchip', text: 'fake-reviewer', exact: true });
    await waitText('.pd .hosted .hostchip', 'fake-reviewer');
    await click({ css: '.pd-foot .btn.primary', text: '保存', exact: true });
    await waitFor('the saved model list', async () => (await count({ css: '.pd-foot .btn.primary[disabled]' })) === 1);
    must((await texts('.prov-item .pi-name')).join() === 'Anthropic,假模型 A,假模型 B', 'the service list is not Anthropic, 假模型 A, 假模型 B');
    must((await count('.prov-item .pdot.ok')) === 2 && (await count('.prov-item .pdot.attn')) === 1, 'the two fakes are not marked usable (and Anthropic not)');
    await inPage(() => { for (let el = document.querySelector('.pd'); el; el = el.parentElement) el.scrollTop = 0; });
    await shot('02-settings-services');
    // Nothing the page holds contains a key: not the DOM, not its storage.
    const leak = await inPage((keys) => {
      const hay = document.documentElement.outerHTML + JSON.stringify(Object.entries(localStorage)) + JSON.stringify(Object.entries(sessionStorage)) + [...document.querySelectorAll('input, textarea')].map((e) => e.value).join('\n');
      return keys.some((k) => hay.includes(k));
    }, [keyA, keyB]);
    must(!leak, 'a provider key is readable in the page after saving');
    // 隐私: the switch reaches the real window (SetWindowDisplayAffinity), on and off again.
    await click({ css: '.set-nav button', text: '隐私' });
    const privacy = { css: '.set-sec button.switch', label: '防截屏' };
    must((await attr(privacy, 'aria-checked')) === 'false' && ((await text('.statusbar')) ?? '').includes('防截屏 关'), 'with ADE_PRIVACY=0 the window does not start with 防截屏 off');
    await click(privacy);
    await waitFor('防截屏 on', async () => (await attr(privacy, 'aria-checked')) === 'true' && ((await text('.statusbar')) ?? '').includes('防截屏 开'));
    await click(privacy);
    await waitFor('防截屏 off', async () => (await attr(privacy, 'aria-checked')) === 'false' && ((await text('.statusbar')) ?? '').includes('防截屏 关'));
    // 数据: the folder the window says it keeps everything in.
    await click({ css: '.set-nav button', text: '数据' });
    must(((await text('.set-sec .pathbox')) ?? '').toLowerCase() === data.toLowerCase(), `the settings name another data folder: ${await text('.set-sec .pathbox')}`);
    await click({ css: '.modal.settings .modal-head .icon-btn', label: '关闭' });
    await waitGone('.modal.settings');
    await waitText('.sfoot', 'API key 已加密保存');
    const saved = JSON.parse(fs.readFileSync(path.join(data, 'providers.json'), 'utf8')).providers;
    must(saved.length === 2 && saved[0].protocol === 'anthropic' && saved[1].protocol === 'openai' && saved[1].models.join() === 'fake-reviewer' && saved.every((p) => p.local), `providers.json is not the two services: ${JSON.stringify(saved)}`);
  });

  // ----- 3 ------------------------------------------------------------------------------------
  const taskPrompt = '读一下 package.json，写一份 notes/smoke.md，再给 package.json 加上 description。';
  await step(3, 'a plain task on Claude Code starts in the scratch repository, which becomes a project', async () => {
    must(((await attr({ css: '.modeseg button', text: '一个 agent' }, 'aria-selected'))) === 'true', 'the composer does not start in 「一个 agent」');
    // With the services, both agents are ready: the composer's agent is Claude Code, and the picker offers pi beside it.
    await waitShown('.capbar .capchip.agentchip[data-runtime="claude-code"]', { timeout: 60000 });
    await click('.capbar .capchip.agentchip');
    await waitShown('.agent-pop .rt-opt[data-runtime="pi"]', { timeout: 30000 });
    must((await count('.agent-pop .rt-opt.on[data-runtime="claude-code"]')) === 1, 'the picker does not mark Claude Code as the agent in use');
    const ready = await inPage(() => [...document.querySelectorAll('.agent-pop .rt-pop-group')].filter((g) => (g.getAttribute('aria-labelledby') ?? '').endsWith('-ready'))
      .flatMap((g) => [...g.querySelectorAll('.rt-opt[data-runtime]')].map((o) => o.getAttribute('data-runtime'))));
    must(ready.includes('claude-code') && ready.includes('pi'), `the picker does not offer both agents as ready: ${ready.join(', ')}`);
    await shot('03a-agent-picker');
    await press('Escape');
    await waitGone('.agent-pop');
    // No project yet: the chip opens the native folder picker (answered above with the scratch repository).
    await click({ css: '.capbar .capchip', text: '选择项目' });
    await waitShown({ css: '.capbar .capchip', text: 'gui-repo · 新项目' });
    must(report.dialog === 1, `the folder picker was asked ${report.dialog} times`);
    await fill('.prompt textarea', taskPrompt);
    must((await count({ css: '.capbar .capchip', text: '假模型 A · fake-impl-a' })) === 1, 'the model chip does not show 假模型 A · fake-impl-a');
    must(((await text('.preview')) ?? '').includes(`127.0.0.1:${relay.port}`), 'the preview does not say where the conversation is sent');
    await waitFor('the send button', async () => (await count({ css: 'button.send:not([disabled])', label: '启动任务' })) === 1);
    await shot('03-home-task-ready');
    await press('Enter', { ctrl: true });
    await waitShown('.task .task-head h2', { timeout: 30000 });
    must(((await text('.task .task-head h2')) ?? '').startsWith('读一下 package.json'), 'the task view does not show the new task');
    await waitShown({ css: '.sidebar .prow .pname', text: 'gui-repo', exact: true });
    must(((await text('.titlebar .tb-crumb')) ?? '').startsWith('gui-repo / '), 'the title bar does not name the project and the task');
    const projects = JSON.parse(fs.readFileSync(path.join(data, 'memory.json'), 'utf8')).projects;
    must(projects.length === 1 && path.resolve(projects[0].root).toLowerCase() === repo.toLowerCase(), `the project's folder is not the scratch repository: ${JSON.stringify(projects.map((p) => p.root))}`);
  });

  // ----- 4 ------------------------------------------------------------------------------------
  await step(4, 'the write to package.json waits on an approval card; nothing is written before the answer', async () => {
    await waitShown('.inline-approval', { timeout: 180000 });
    await waitText('.task .state-tag', '等你审批');
    must((await count('.inspector .acard')) === 1, 'the inspector shows no approval card (or more than one)');
    must(((await text('.inspector .acard .ca-row .ca-v')) ?? '').toLowerCase() === path.join(repo, 'package.json').toLowerCase(), 'the card does not show the file the call wants to write');
    must(((await text('.statusbar')) ?? '').includes('1 个操作等你审批'), 'the status bar does not count the waiting approval');
    must((await count({ css: '.sidebar .trow .count.attn', text: '1', exact: true })) === 1, 'the task row in the sidebar has no approval badge');
    const rows = await texts('.task .steps .step .step-row');
    must(rows.length === 3 && rows[0].includes('读取') && rows[1].includes('写入') && rows[1].includes('notes\\smoke.md') && rows[1].includes('策略放行') && rows[2].includes('package.json') && rows[2].includes('等待审批'),
      `the three steps do not read read / allowed write / waiting write: ${JSON.stringify(rows)}`);
    must(fs.readFileSync(path.join(repo, 'package.json'), 'utf8') === PKG0, 'package.json changed before the approval');
    must(fs.readFileSync(path.join(repo, 'notes', 'smoke.md'), 'utf8') === NOTE, 'the write the policy allows did not happen');
    await shot('04-task-approval');
  });

  // ----- 5 ------------------------------------------------------------------------------------
  await step(5, '「允许这一次」 lets the call run; the turn completes under its stop\'s verdict; the task stops', async () => {
    await click({ css: '.inline-approval .btn.allow', text: '允许这一次' });
    await waitGone('.inline-approval');
    // The evidence gate (step 6) decided the turn's stop: its verdict's line stands where the turn's line stood. The
    // project has no check yet (unchecked), the protected package.json is an item for the user's look, nothing went back.
    // (a verdict's line, not the line that says the check is under way)
    const verdicts = '.task .ev-unit:not(.ev-measuring)';
    await waitShown(verdicts, { timeout: 120000 });
    await waitText('.task .state-tag', '等你回复', { timeout: 30000 });
    must(fs.readFileSync(path.join(repo, 'package.json'), 'utf8') === PKG1, 'package.json does not have the approved content');
    const state = await attr(verdicts, 'data-state');
    must(state === 'unchecked' && ((await text(verdicts)) ?? '').includes('受保护的路径') && (await count('.task .ev-stitch')) === 0,
      `the first turn's verdict is not unchecked with the protected path to look at, or a push went back: ${state} ${await text(verdicts)}`);
    const rows = await texts('.task .steps .step .step-row');
    must(rows.length === 3 && rows[2].includes('你已允许'), `the approved step is not marked 你已允许: ${JSON.stringify(rows)}`);
    must((await count('.inspector .acard')) === 0 && !((await text('.statusbar')) ?? '').includes('等你审批'), 'an approval is still shown after the answer');
    must(((await text('.task .msg-agent .prose')) ?? '').startsWith('Done: notes/smoke.md'), "the model's closing words are not in the transcript");
    await shot('05-task-turn-done');
    // A plain task waits for more messages: one more goes in, and is answered.
    await fill('.task .composer textarea', FOLLOW_UP);
    await press('Enter');
    await waitFor('the second turn\'s verdict', async () => (await count(verdicts)) === 2, { timeout: 120000 });
    // It changed nothing: its stop takes the first one's verdict over and says so (step 6 §4.4 step 4, `ev.inherited`).
    const second = { css: verdicts, nth: 1 };
    must((await attr(second, 'data-state')) === 'unchecked' && ((await text(second)) ?? '').includes('沿用那次的结果'), `the second turn, which changed nothing, does not take the first one's verdict over: ${await text(second)}`);
    must((await texts('.task .msg-user .bubble')).at(-1) === FOLLOW_UP && (await value('.task .composer textarea')) === '', 'the follow-up message is not in the transcript, or still in the composer');
    must((await texts('.task .msg-agent .prose')).at(-1) === 'You are welcome.', 'the answer to the follow-up message is not in the transcript');
    // The user ends the task.
    await click({ css: '.task .th-actions .btn', text: '结束任务' });
    await waitText('.task .state-tag', '已停止', { timeout: 30000 });
    await stopNoise('.task', 'the plain task stopped with 「结束任务」');
    must((await attr('.task .composer textarea', 'disabled')) != null, 'the composer of a stopped task still takes messages');
  });

  // ----- 6 ------------------------------------------------------------------------------------
  await step(6, "the task's 改动 tab shows what it changed", async () => {
    await click({ css: '.task .tabs button', text: '改动' });
    await waitShown('.changes .ch-file');
    const files = await texts('.changes .ch-file .fname b');
    must(files.slice().sort().join() === 'package.json,smoke.md', `the changed files are not package.json and notes/smoke.md: ${files.join()}`);
    await click({ css: '.changes .ch-file', text: 'package.json' });
    await waitText('.changes .diff-path', 'package.json');
    const added = await texts('.changes .diff-body .dl.add .txt');
    const removed = await texts('.changes .diff-body .dl.del .txt');
    must(added.length === 1 && added[0] === PKG1.trim() && removed.length === 1 && removed[0] === PKG0.trim(), `the diff of package.json is not one line replaced: +${JSON.stringify(added)} -${JSON.stringify(removed)}`);
    await shot('06-task-changes');
    await click({ css: '.task .tabs button', text: '权限清单' });
    await waitShown('.manifest .mf-grid');
    must(((await text({ css: '.manifest .mf-row', text: '工作目录' })) ?? '').toLowerCase().includes(repo.toLowerCase()), 'the manifest does not name the scratch repository as the working folder');
    must(((await text({ css: '.manifest .mf-row', text: '模型服务' })) ?? '').includes('假模型 A'), 'the manifest does not name the model service');
    // The label keeps to one line beside a real, long path (its box is as tall as the path's lines; its text is not).
    const label = await inPage(() => {
      const span = [...document.querySelectorAll('.manifest .mf-row')].find((x) => x.textContent.includes('工作目录')).querySelector('span');
      const range = document.createRange();
      range.selectNodeContents(span);
      return [Math.round(span.getBoundingClientRect().width), range.getClientRects().length];
    });
    if (label[1] > 1) finding(`权限清单: with a real path the label 「工作目录」 is squeezed to ${label[0]} px and breaks over ${label[1]} lines; src/views/Task.tsx ManifestView, the .mf-row of the worktree`);
    await shot('06b-task-manifest');
  });

  // ----- 7 ------------------------------------------------------------------------------------
  await step(7, 'the project gets a check, a plan phase and a work item', async () => {
    await click({ css: '.sidebar .prow .pmain', text: 'gui-repo' });
    await waitShown('.project .pj-head');
    must((await value('.project .pj-name')) === 'gui-repo', 'the project page does not show the project');
    // 概览: the stopped task left a handoff the core wrote.
    await waitShown('.project .htl-row');
    must((await count('.project .htl-row')) === 1, 'the overview does not show exactly one handoff');
    await click({ css: '.project .tabs button', text: '检查' });
    await click({ css: '.ck-bar .btn', text: '添加检查' });
    await fill({ css: '.ck-tr input', label: '标识' }, 'unit');
    await fill({ css: '.ck-tr input', label: '名称' }, '单元测试');
    await fill({ css: '.ck-tr input', label: '命令' }, 'node check.js');
    // The core also reads package.json and offers its test script.
    await click({ css: '.ck-bar .btn', text: '从项目文件发现' });
    await waitShown({ css: '.found .fchip', text: 'npm test' });
    await click({ css: '.ck-bar .btn.primary', text: '保存', exact: true });
    await waitText('.checks .ck-foot', '生效中');
    must(((await text({ css: '.project .tabs button', text: '检查' })) ?? '').endsWith('1'), 'the 检查 tab does not count one check');
    await shot('07-project-check');

    await click({ css: '.project .tabs button', text: '计划' });
    await click({ css: '.plan-empty .btn', text: '自己建第一个阶段' });
    await waitShown('.planb .g-row.phase.active');
    await click({ css: '.planb .g-add', text: '工作项' });
    await waitShown({ css: '.spanel', label: '工作项' });
    await fill({ css: '.spanel input.sp-name', label: '标题' }, 'Add mul');
    await press('Enter');
    await waitShown({ css: '.planb .g-iname', text: 'Add mul', exact: true });
    await click({ css: '.spanel .ckchip', text: '单元测试' });
    await waitShown({ css: '.spanel .ckchip.on', text: '单元测试' });
    // Saved by the core, in its own words (the board showed the edit before the save landed).
    await waitFor('the plan in the data folder', () => {
      const items = JSON.parse(fs.readFileSync(path.join(data, 'memory.json'), 'utf8')).plans?.[0]?.plan?.phases?.[0]?.items ?? [];
      return items.length === 1 && items[0].title === 'Add mul' && items[0].checks.join() === 'unit';
    });
    await inPage(() => { document.querySelector('.spanel').scrollTop = 0; });
    await shot('07b-plan-item');
  });

  // ----- 8 ------------------------------------------------------------------------------------
  const implModel = { css: '.sn-model', within: { css: '.rail .snode', nth: 1 } };
  await step(8, 'the pipeline composer accepts 实现 → 审查 on the work item', async () => {
    await click({ css: '.spanel .sp-pipe', text: '用流水线开始' });
    await waitShown('.prompt.pipe .rail');
    must((await attr({ css: '.modeseg button', text: '流水线' }, 'aria-selected')) === 'true', 'the composer did not open in 「流水线」');
    must(((await text('.prompt.pipe .itemchip')) ?? '').includes('Add mul'), 'the work item is not attached');
    must(((await value('.prompt.pipe textarea')) ?? '').includes('「Add mul」'), 'the request is not prefilled with the work item');
    // With no Anthropic key the composer's own default is refused until a service is picked: noted, then picked.
    const before = await waitFor('the first preview', async () => { const e = await texts('.pf-issues .pf-line.err'); const ok = (await count('.rail:not(.stale)')) === 1 && (await count('.dm .dm-row:not(.dm-th)')) > 0; return e.length || ok ? { e } : null; }, { timeout: 30000 });
    if (before.e.length) finding(`流水线 composer, nothing picked yet, only third-party services have a key: 「${before.e.join(' / ')}」 and 启动 is disabled until 实现 is given a service by hand (the single-agent composer picks the first usable service by itself)`);
    await click({ css: '.rail .snode .sn-switch', label: '跳过「方案」' });
    await click({ css: '.rail .snode .sn-switch', label: '跳过「测试」' });
    await click(implModel);
    // The stage's panel: its agent (the runtime step), then its service.
    await waitShown({ css: '.prompt.pipe .cappanel .cp-label', text: '「实现」用哪个模型服务' });
    must((await count('.prompt.pipe .cappanel .rt-stage-agent')) === 1, 'the stage panel does not offer the stage\'s agent');
    await click({ css: '.prompt.pipe .cappanel .provpick .pp', text: '假模型 A' });
    await waitShown({ css: '.prompt.pipe .cappanel .seg button.on', text: 'fake-impl-a', exact: true });
    await click(implModel);
    await waitGone('.prompt.pipe .cappanel');
    await fill('.prompt.pipe textarea', GOAL);
    await waitFor('the preview to accept the run', async () => (await count('button.send.wide:not([disabled])')) === 1 && (await count('.rail.stale')) === 0 && (await count('.pf-issues')) === 0, { timeout: 30000 });
    const rows = await texts('.dm .dm-row:not(.dm-th)');
    must(rows.length === 2 && rows[0].startsWith('实现') && rows[0].includes('假模型 A') && rows[1].startsWith('审查') && rows[1].includes('fake-reviewer') && rows[1].includes('假模型 B'),
      `the duty matrix is not 实现 on 假模型 A and 审查 on 假模型 B: ${JSON.stringify(rows)}`);
    must((await count({ css: '.rail .sn-badge.other', text: '另一家' })) === 1, 'the review node does not say it is on another service');
    must((await count({ css: '.ckbar .ckm.locked', text: '单元测试' })) === 1, "the work item's check is not locked to 必须通过");
    must(((await text('.pv-notes')) ?? '').includes('未提交的改动'), 'the composer does not warn about the uncommitted changes of the plain task');
    await shot('08-pipeline-compose');
  });

  // ----- 9 ------------------------------------------------------------------------------------
  let runId = '';
  await step(9, 'the run goes through its stages to 「等你决定」', async () => {
    await click({ css: 'button.send.wide', text: '启动流水线' });
    await waitShown('.task.run .task-head h2', { timeout: 30000 });
    must(((await text('.task.run .task-head h2')) ?? '') === GOAL, 'the run view does not show the new run');
    // On a 1440 window the inspector tucks into the title bar on this view.
    must((await count('.inspector')) === 0 && (await count('.titlebar .insp-pill')) === 1, 'the inspector did not tuck into its title-bar button on the run view');
    const seen = new Set();
    let pictured = false;
    await waitFor('「等你决定」', async () => {
      const s = (await text('.task.run .task-head .state-tag')) ?? '';
      if (s && !seen.has(s)) { seen.add(s); note(`  run: ${s}`); }
      if (!pictured && s === '正在审查' && (await count('.smap .mnode.live')) === 1) { pictured = true; await shot('09-run-in-progress'); }
      if ((s === '内核检查中' || s === '净室复检中') && ((await text('.statusbar .sb-item:first-child')) ?? '') === '空闲') finding('status bar: reads 「空闲」 while a pipeline is in 「内核检查中」 or 「净室复检中」 (it counts live tasks only); src/App.tsx, the footer');
      if (s === '等你处理') throw new Failed(`the run stopped and waits: ${(await text('.task.run .run-now')) ?? ''}`);
      return s === '等你决定';
    }, { timeout: 600000, every: 400 });
    must(['正在实现', '正在审查'].every((s) => seen.has(s)), `the run view did not show both stages while they ran: ${[...seen].join(' → ')}`);
    await click({ css: '.run-tabs button', text: '流程' });
    await waitShown('.smap');
    const nodes = await texts('.smap .mnode:not(.ghost)');
    must(nodes.length === 2 && nodes[0].startsWith('实现者') && nodes[1].startsWith('审查员'), `the stage map does not show the implementer and the reviewer: ${JSON.stringify(nodes)}`);
    must((await count('.smap .mcore.ok')) >= 2 && (await count('.smap .mcore.bad')) === 0, 'the core check and the clean room are not both shown as passed');
    must((await count('.smap .myou.s-waiting')) === 1, 'the map does not end in a waiting 「你决定」');
    // The whole flow fits its card: 「你决定」 is in view without scrolling sideways.
    const fit = await inPage(() => { const m = document.querySelector('.smap').getBoundingClientRect(); const y = document.querySelector('.smap .myou').getBoundingClientRect(); const c = document.querySelector('.rl-map').getBoundingClientRect(); return y.right <= c.right + 0.5 && m.right <= c.right + 0.5; });
    must(fit, 'the stage map is wider than its card');
    // The handoff packet of the review (the step selected now): exactly what that stage was given,
    // checked against its sha256 by the core.
    await waitText('.adetail .ad-title', '审查员');
    await click({ css: '.adetail .ad-acts .btn', text: '交接包' });
    await waitShown('.modal.handoff .hp-text', { timeout: 20000 });
    const packet = (await text('.modal.handoff .hp-text')) ?? '';
    must(packet.includes('stage="review"') && /src\/mul\.js \(\+1 [−-]0\)/.test(packet) && packet.includes('unit passed'), `the handoff packet is not the review's (the implementer's file and the core's check): ${packet}`);
    must((await count('.modal.handoff .hp-ok')) === 1, 'the handoff packet is not confirmed against the run record');
    await shot('09b-handoff-packet');
    await click({ css: '.modal.handoff .icon-btn', label: '关闭' });
    await waitGone('.modal.handoff');
    // The implement stage's own conversation: a stage task the UI learned about from the core.
    await click({ css: '.smap .mnode', nth: 0 });
    await waitText('.adetail .ad-title', '实现者');
    must(((await text('.adetail .band.core')) ?? '').includes('src/mul.js'), 'the core band does not list the file the stage wrote');
    must(((await text('.adetail .band.said-band')) ?? '').includes('Added mul.'), "the agent's own summary is not shown in its band");
    await click({ css: '.adetail .ad-acts .btn', text: '查看这一步的对话' });
    await waitShown('.sheet .task .convo');
    must((await count('.sheet .msg-core .core-tag')) >= 1, 'the stage conversation does not mark the core\'s own instruction');
    must((await texts('.sheet .steps .step .step-row')).some((r) => r.includes('交改动')), 'the stage conversation does not show the submission');
    await stopNoise('.sheet', 'a pipeline stage that handed in its result');
    await shot('09c-stage-conversation');
    await click({ css: '.sheet .task-head .icon-btn', label: '关闭' });
    await waitGone('.sheet');
    await shot('09d-run-flow-done');
    const runs = fs.readdirSync(path.join(data, 'runs')).filter((d) => d.startsWith('r-'));
    must(runs.length === 1, `the data folder holds ${runs.length} runs`);
    runId = runs[0];
  });

  // ----- 10 -----------------------------------------------------------------------------------
  await step(10, '「你决定」 shows the verdict and the stored patch', async () => {
    await click({ css: '.run-tabs button', text: '你决定' });
    await waitShown('.decide .verdict');
    await waitShown('.decide .patchbox .ch-file', { timeout: 20000 });
    must((await count('.decide .verdict.g-green')) === 1 && ((await text('.decide .vc-title')) ?? '') === '可以应用', `the verdict is not green 「可以应用」: ${(await text('.decide .vc-title')) ?? ''}`);
    const facts = (await text('.decide .vc-facts')) ?? '';
    must(facts.includes('unit ✓') && facts.includes('通过 · 假模型 B（另一家）'), `the verdict's facts do not show the clean-room check and the review on the other service: ${facts}`);
    const record = JSON.parse(fs.readFileSync(path.join(data, 'runs', runId, 'run.json'), 'utf8'));
    must(((await text('.decide .patchbox .ch-head')) ?? '').includes(record.patch.sha256.slice(0, 10)), "the patch's sha256 shown is not the run record's");
    // The implementer's two files: src/mul.js, and the one whose name tries to pass for the core's words, its hidden
    // characters shown.
    const names = await texts('.decide .patchbox .ch-file .fname b');
    must(names.length === 2 && names[0] === 'mul.js' && names[1] === HOSTILE_SHOWN, `the patch is not src/mul.js and the hostile name shown as text: ${JSON.stringify(names)}`);
    must((await texts('.decide .patchbox .ch-file')).every((t) => t.includes('实现 r1')), 'a file is not tagged with the stage that wrote it');
    const added = await texts('.decide .patchbox .diff-body .dl.add .txt');
    must(added.join('\n') === MUL.trim(), `the diff is not the line the implementer wrote: ${JSON.stringify(added)}`);
    const extra = await inPage(() => [...document.querySelectorAll('.decide .patchbox .diff-body .dl.ctx')].map((el) => [...el.querySelectorAll('.ln')].map((x) => x.textContent).join(' | ')));
    if (extra.length) finding(`你决定, the patch of one added line: shows ${extra.length} more row, numbered ${extra[0]}, that is not in the patch (the empty text after the patch's last newline is read as a context line); src/util.tsx parseDiff`);
    must((await texts('.decide .ledger .lg-row:not(.th)')).length === 2, 'the custody ledger does not have the two stages');
    must(!fs.existsSync(path.join(repo, 'src', 'mul.js')), "the project folder already has the run's file before any decision");
    // The dock floats over the page: scrolled to the end, the last ledger row ends above it.
    const clear = await inPage(() => { const sc = document.querySelector('.dock-scroll'); sc.scrollTop = sc.scrollHeight; const last = [...document.querySelectorAll('.ledger .lg-row')].at(-1).getBoundingClientRect(); const dock = document.querySelector('.dock-bar').getBoundingClientRect(); sc.scrollTop = 0; return last.bottom <= dock.top + 0.5; });
    must(clear, 'the decision dock covers the last row of the custody ledger');
    await shot('10-run-decide');
  });

  // ----- 11 -----------------------------------------------------------------------------------
  await step(11, '「应用到项目」 writes the patch into the project folder, uncommitted; the work item is done', async () => {
    await click({ css: '.dock-bar .btn.primary', text: '应用到项目' });
    await waitShown('.dock-bar .db-confirm');
    must(((await text('.dock-bar .db-confirm')) ?? '').toLowerCase().includes(repo.toLowerCase()), 'the confirmation does not name the project folder');
    await shot('11-apply-confirm');
    await click({ css: '.dock-bar .db-confirm .btn.primary', text: '确认应用' });
    await waitText('.task.run .task-head .state-tag', '已应用', { timeout: 120000 });
    await waitShown('.decide .outcome.ok');
    must(((await text('.decide .outcome.ok')) ?? '').includes('2 个文件的改动写进了项目文件夹'), `the outcome card does not say two files were written: ${await text('.decide .outcome.ok')}`);
    must((await count('.dock-bar')) === 0, 'the decision dock is still there after the run closed');
    must(fs.readFileSync(path.join(repo, 'src', 'mul.js'), 'utf8').replace(/\r\n/g, '\n') === MUL, 'src/mul.js in the project folder does not have the patch content');
    must(fs.readFileSync(path.join(repo, 'src', HOSTILE_NAME), 'utf8').replace(/\r\n/g, '\n') === 'named by the agent\n', 'the file with the hostile name is not in the project folder as the patch wrote it');
    must(fs.readFileSync(path.join(repo, 'package.json'), 'utf8') === PKG1, "the plain task's uncommitted change was lost");
    must(git(['rev-parse', 'HEAD']).out === head0 && git(['diff', '--cached', '--name-only']).out === '', 'applying committed or staged something');
    // NUL-separated, so the hostile name comes as it is (git quotes it otherwise)
    const status = git(['status', '--porcelain', '-z', '--untracked-files=all']).out.split('\0').filter(Boolean).map((l) => l.trim()).sort();
    const expected = ['?? notes/smoke.md', '?? src/mul.js', `?? src/${HOSTILE_NAME}`, 'M package.json'].sort();
    must(status.join('\n') === expected.join('\n'), `git status is not the four expected changes: ${status.join(' | ')}`);
    await waitFor('the run worktree to be removed', () => !fs.readdirSync(worktrees).some((d) => d.startsWith(runId)) && git(['worktree', 'list', '--porcelain']).out.split('\n').filter((l) => l.startsWith('worktree ')).length === 1, { timeout: 30000 });
    must(git(['for-each-ref', 'refs/ade']).out === '', "the run's refs are still in the repository");
    // The work item was closed by the core, by this run.
    await waitShown('.task.run .th-meta .th-item.s-done', { timeout: 20000 });
    const item = JSON.parse(fs.readFileSync(path.join(data, 'memory.json'), 'utf8')).plans[0].plan.phases[0].items[0];
    must(item.status === 'done' && item.done_by === `run:${runId}`, `the work item is not done by the run: ${item.status} ${item.done_by}`);
    await shot('11b-run-applied');
  });

  // ----- 12 -----------------------------------------------------------------------------------
  await step(12, 'the audit chain verifies in the window', async () => {
    // Still on the run view: the inspector opens from its title-bar button as a layer.
    await click('.titlebar .insp-pill');
    await waitShown('.inspector.overlay');
    await click({ css: '.inspector .segmented button', text: '网络' });
    await waitShown('.inspector .net .tl-row.model');
    const blocked = await texts('.inspector .net .tl-row.bad .tl-main');
    if (blocked.length) finding(`the network timeline lists ${blocked.length} blocked or rejected connections: ${blocked.slice(0, 4).join(' | ')}`);
    await shot('12a-network');
    await click({ css: '.inspector .segmented button', text: '审计' });
    await click({ css: '.inspector .audit .btn.primary', text: '校验完整链' });
    await waitShown('.inspector .audit .verify', { timeout: 30000 });
    const verdict = (await text('.inspector .audit .verify')) ?? '';
    const lines = fs.readFileSync(path.join(data, 'audit.jsonl'), 'utf8').split('\n').filter(Boolean).length;
    const m = /^完整：(\d+) 条记录全部校验通过$/.exec(verdict);
    must(!!m, `the audit view does not say the chain is complete: ${verdict}`);
    // Verifying is itself not logged, so the count is the log's (other entries may have followed).
    must(Number(m[1]) <= lines && Number(m[1]) > 50, `the audit view verified ${m[1]} entries, the log has ${lines}`);
    const wide = await inPage(() => { const b = document.querySelector('.inspector .insp-body'); const w = [b.scrollWidth, b.clientWidth]; for (let el = b; el; el = el.parentElement) el.scrollLeft = 0; return w; });
    if (wide[0] > wide[1] + 1) finding(`inspector 审计: with a real data folder the tab is ${wide[0]} px wide in a ${wide[1]} px column and scrolls sideways (the path under 「位置」 does not wrap); src/views/Inspector.tsx Audit`);
    await shot('12-audit-verified');
    await press('Escape');
    await waitGone('.inspector.overlay');
    // Home again: the applied run no longer waits, the plain task is the recent one.
    await click('.sidebar .newtask-btn');
    await waitShown('h1.hero');
    must((await count('.dstrip')) === 0 && (await count('.inspector')) === 1, 'home still shows a run waiting on the user, or the inspector is not docked there');
    await shot('12b-home-after');
  });

  // ----- 13 -----------------------------------------------------------------------------------
  await step(13, 'a plain task on pi, the evidence gate on: its stub goes back within the turn, its fix passes the check after the stop', async () => {
    // Home's composer (step 12 ends there), in the project; pi chosen in the agent picker, on the app's services.
    must((await attr({ css: '.modeseg button', text: '一个 agent' }, 'aria-selected')) === 'true', 'the composer is not on 「一个 agent」');
    // (the project's chip carries its glyph's letter before its name)
    const projectChip = { css: '.capbar .capchip:not(.agentchip)', text: 'gui-repo' };
    if ((await count(projectChip)) === 0) {
      await click({ css: '.capbar .capchip', text: '选择项目' });
      await click({ css: '.cappanel .projpick .pjp', text: 'gui-repo' });
    }
    await waitShown(projectChip);
    await click('.capbar .capchip.agentchip');
    const piRow = '.agent-pop .rt-opt[data-runtime="pi"]';
    await waitShown(piRow);
    const gateway = `${piRow} .rt-opt-auth button[data-mode="gateway"]`;
    await click((await count(gateway)) ? gateway : piRow);
    await waitShown('.capbar .capchip.agentchip[data-runtime="pi"]');
    await waitGone('.agent-pop');
    must((await count({ css: '.capbar .capchip', text: '假模型 A · fake-impl-a' })) === 1, 'the model chip does not show 假模型 A · fake-impl-a for pi');
    await fill('.prompt textarea', PI_PROMPT);
    await waitFor('the send button', async () => (await count({ css: 'button.send:not([disabled])', label: '启动任务' })) === 1, { timeout: 30000 });
    await shot('13-home-pi-ready');
    await press('Enter', { ctrl: true });
    await waitShown('.task .task-head h2', { timeout: 30000 });
    must(((await text('.task .task-head h2')) ?? '').startsWith(PI_PROMPT.slice(0, 10)), 'the task view does not show the pi task');
    // The stub's stop goes back within the turn (the push, drawn as a stitch); the fix's stop is allowed, and the
    // project's check runs after it and passes (the verdict's line says so).
    await waitShown('.task .ev-stitch', { timeout: 180000 });
    await waitShown('.task .ev-unit[data-state="passed"]', { timeout: 180000 });
    // the check after the stop has run, on the fix (its chip has its time, not the clock of one that waits)
    await waitFor('the check after the stop', async () => (await count('.task .ev-after')) === 0 && (await count('.task .ev-unit[data-state="passed"] .ev-chip[data-check="unit"] .ev-chip-ms')) === 1, { timeout: 120000 });
    must(fs.readFileSync(path.join(repo, 'src', 'sub.js'), 'utf8') === SUB, 'src/sub.js does not hold the fix');
    const pushed = (await text({ css: '.task .ev-stitch .ev-stitch-title', nth: 0 })) ?? '';
    must(pushed.length > 0, 'the push has no title');
    const stops = JSON.parse(`[${fs.readFileSync(path.join(data, 'audit.jsonl'), 'utf8').split('\n').filter((l) => l.includes('"stop_decision"')).map((l) => JSON.stringify(JSON.parse(l).event)).join(',')}]`);
    const own = stops.filter((e) => e.task_id && stops.some((x) => x.task_id === e.task_id && x.decision === 'push'));
    must(own.some((e) => e.decision === 'push' && e.state === 'gaps') && own.some((e) => e.decision === 'allow'), `the audit does not record the pi task's push and its allowed stop: ${JSON.stringify(own)}`);
    await shot('13b-pi-evidence');
    await click({ css: '.task .th-actions .btn', text: '结束任务' });
    await waitText('.task .state-tag', '已停止', { timeout: 30000 });
  });

  // ----- 14 to 18: once the flow is through ---------------------------------------------------
  if (flag('hold')) {
    note(`holding: the window stays open until ${releaseFile} exists`);
    while (!fs.existsSync(releaseFile) && appCode === undefined) await sleep(500);
  }
  await step(14, 'the app closes from its own button; nothing it started is left running', quit);

  // ----- 15 -----------------------------------------------------------------------------------
  await step(15, 'started again, the window shows the project, the plan, the handoffs and the applied run from disk', async () => {
    await attach(await launch());
    // The keys are still there (DPAPI files), so both services are usable without typing anything.
    await waitText('.sfoot', 'API key 已加密保存');
    await waitShown({ css: '.sidebar .prow .pname', text: 'gui-repo', exact: true });
    // Conversations are kept in memory only: the tasks are gone, the run and its record are not.
    must((await count('.sidebar .trow')) === 0, 'a task is listed after a restart (conversations are not stored)');
    must(((await text('.sidebar .rrow')) ?? '').includes(GOAL) && ((await text('.sidebar .rrow .rr-state')) ?? '') === '已应用', `the sidebar does not list the applied run: ${await text('.sidebar .rrow')}`);
    must((await count('.dstrip')) === 0 && ((await text('.statusbar')) ?? '').includes('空闲'), 'a restarted app with nothing open shows something waiting');
    await click({ css: '.sidebar .rrow', text: GOAL });
    await waitShown('.decide .outcome.ok');
    must(((await text('.task.run .task-head .state-tag')) ?? '') === '已应用', 'the run does not open as applied');
    must((await count('.decide .verdict.g-green')) === 1 && (await texts('.decide .ledger .lg-row:not(.th)')).length === 2, 'the closed run lost its verdict or its custody ledger');
    await shot('15-restart-run');
    await click({ css: '.sidebar .prow .pmain', text: 'gui-repo' });
    // 概览: one handoff from each plain task (Claude Code's, pi's) and one from the run, all written by the core.
    await waitFor('the three handoffs', async () => (await count('.project .htl-row')) === 3);
    must(((await text('.project .ov-side')) ?? '').includes('unit') && ((await text('.project .ov-side')) ?? '').includes('1/1 个工作项完成'), 'the overview lost the check or the plan');
    const tags = await inPage(() => [...document.querySelectorAll('.project .htl-row')].map((r) => [norm(r.querySelector('.hb-top b')?.textContent), norm(r.querySelector('.hb-top .state-tag')?.textContent)]));
    const ofRun = tags.find(([title]) => title === GOAL);
    if (ofRun?.[1] === '已停止') finding('项目概览: the handoff of the applied run is labelled 「已停止」 (its state is "applied"; anything but ended or failed reads as stopped); src/views/Memory.tsx HandoffBody');
    await shot('15b-restart-project');
    await click({ css: '.project .tabs button', text: '计划' });
    await waitShown({ css: '.planb .g-iname', text: 'Add mul', exact: true });
    must((await count('.planb .g-row.item .ig.done')) === 1, 'the work item is not shown as done after a restart');
    const entries = fs.readFileSync(path.join(data, 'audit.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).event.type);
    must(entries.filter((t) => t === 'app_start').length === 2, `the audit log has ${entries.filter((t) => t === 'app_start').length} app_start entries after two starts`);
    await quit();
  });
  await stopEverything();

  await step(16, 'every model request carried the real key; the task token never left; no key in plain text on disk', async () => {
    report.model = { requests: modelLog.length, by_protocol: { anthropic: modelLog.filter((r) => r.proto === 'anthropic').length, openai: modelLog.filter((r) => r.proto === 'openai').length }, plain_task: modelLog.filter((r) => r.stage === 'plain').length, pi_task: modelLog.filter((r) => r.stage === 'pi').length };
    must(modelLog.length > 0 && modelLog.every((r) => r.key_ok), `${modelLog.filter((r) => !r.key_ok).length} of ${modelLog.length} model requests did not carry the real key`);
    must(!modelLog.some((r) => r.token_leaked), 'a task token reached the model service');
    must(report.model.plain_task === 5, `the plain task asked the model ${report.model.plain_task} times (5 expected: read, write, write, done, and the follow-up)`);
    const piSteps = modelLog.filter((r) => r.stage === 'pi').map((r) => r.step);
    must([0, 1, 2, 3].every((n) => piSteps.includes(n)), `the pi task's conversation did not take its four answers (the stub, the stop sent back, the fix, the stop): steps ${piSteps.join(', ')}`);
    const stages = modelLog.filter((r) => r.run === 3 && r.step != null);
    must(stages.some((r) => r.stage === 'implement' && r.proto === 'anthropic' && r.model === 'fake-impl-a') && stages.some((r) => r.stage === 'review' && r.proto === 'openai' && r.model === 'fake-reviewer') && !stages.some((r) => r.stage === 'review' && r.proto !== 'openai'),
      'the stages did not run on the services the composer showed (实现 on 假模型 A in Anthropic format, 审查 on 假模型 B in OpenAI format)');
    // The webview has exited: its profile (cache, form data, storage) can be read too.
    const scan = filesContaining(data, [keyA, keyB]);
    report.model.key_scan = { files: scan.files, unreadable: scan.unread, hits: scan.hits };
    must(scan.hits.length === 0, `a provider key is in plain text in the data folder: ${scan.hits.join(', ')}`);
    must(scan.unread === 0 && scan.files > 20, `the key scan read ${scan.files} files of the data folder and could not read ${scan.unread}`);
    must(fs.readdirSync(path.join(data, 'secrets')).filter((f) => f.endsWith('.dpapi')).length === 2, 'the data folder does not hold the two DPAPI-protected keys');
  }, { after: true });

  await step(17, 'no error in the webview console, no error toast, and the commands of the flow were answered through the real IPC', async () => {
    const need = ['status', 'list_providers', 'save_provider', 'set_provider_key', 'provider_models', 'set_privacy', 'create_task', 'respond_permission', 'send_message', 'stop_task', 'task_changes',
      'list_projects', 'save_project', 'suggest_checks', 'save_plan', 'preflight_run', 'start_run', 'list_tasks', 'run_inputs', 'run_patch', 'run_action', 'verify_audit',
      // the runtime step's and step 6's: the agents, the composer's dry run, a model's controls, the stop gate's preview, the reliability line
      'list_runtimes', 'preview_task', 'model_caps', 'evidence_preview', 'model_reliability'];
    const missing = need.filter((c) => !report.ipc[c]?.ok);
    must(missing.length === 0, `never answered ok through the real IPC: ${missing.join(', ')} (seen: ${Object.keys(report.ipc).join(', ')})`);
    const bad = Object.entries(report.ipc).filter(([, v]) => v.error > 0).map(([k, v]) => `${k} ×${v.error}`);
    must(bad.length === 0, `commands answered with an error: ${bad.join(', ')}`);
    must(report.toasts.length === 0, `the window showed error toasts: ${report.toasts.join(' | ')}`);
    must(report.reloads === 0, `the page loaded again ${report.reloads} times in the middle of the flow`);
    const errors = report.console.filter((c) => !c.level.includes('warning'));
    must(errors.length === 0, `the webview console has ${errors.length} errors: ${errors.slice(0, 3).map((c) => c.text).join(' | ')}`);
  }, { after: true });

  await step(18, "the owner's real data folder did not change", async () => {
    const after = snapshot(realData);
    const changed = [...new Set([...realBefore.keys(), ...after.keys()])].filter((k) => realBefore.get(k) !== after.get(k));
    must(changed.length === 0, `${changed.length} files under ${realData} changed during the run (is the real app open?): ${changed.slice(0, 5).map((f) => path.relative(realData, f)).join(', ')}`);
  }, { after: true });
}

let stopped = false;
/** Stops what this script started and nothing else: the app by its process id, whatever of its
 *  own process tree outlives it, the window helper, the fake model and the relay. */
async function stopEverything() {
  if (stopped) return;
  stopped = true;
  try { cdp?.ws.close(); } catch { /* closed */ }
  if (app && appCode === undefined) {
    try {
      const tree = descendants(processTable(), app.pid);
      try { process.kill(app.pid); } catch { /* gone */ }
      await Promise.race([appExited, sleep(5000)]);
      await sleep(1500);
      const table = processTable();
      for (const p of tree.filter((x) => alive(table, x))) {
        note(`stopping ${p.name} ${p.pid}, left behind by the app`);
        try { process.kill(p.pid); } catch { /* gone */ }
      }
    } catch (e) {
      // The process list could not be read: the app itself is still stopped by its id.
      try { process.kill(app.pid); } catch { /* gone */ }
      note(`could not look for processes the app left behind: ${e.message}`);
    }
  }
  try { parker?.ps.kill(); } catch { /* gone */ }
  if (fake) { fake.child.removeAllListeners('exit'); try { fake.child.kill(); } catch { /* gone */ } }
  relay?.server.close();
  relay?.server.closeAllConnections?.();
}

/** The scratch data, the repository and the run worktrees registered in it. What is left, if anything. */
function removeScratchData() {
  const mine = [worktrees, data, repo, nohooks, profile];
  for (const d of mine) removeTree(d);
  return mine.filter((d) => fs.existsSync(d));
}

let crash = null;
try {
  await main();
} catch (e) {
  crash = e;
  note(`stopped: ${e?.stack ?? e}`);
} finally {
  await stopEverything();
}
report.seconds = Math.round((Date.now() - t0) / 1000);
report.model_log = modelLog;
if (crash) report.crash = String(crash?.stack ?? crash);
let left = [];
if (!flag('keep')) {
  // The webview lets go of its profile a moment after it exits.
  for (let i = 0; i < 5 && (i === 0 || left.length); i++) { await sleep(1000 + i * 1000); left = removeScratchData(); }
  if (left.length) report.leftover = left;
}
fs.writeFileSync(path.join(scratch, 'gui-report.json'), JSON.stringify(report, null, 2));

console.log('');
for (const s of report.steps) console.log(`${s.result === 'PASS' ? 'PASS' : s.result === 'FAIL' ? 'FAIL' : 'SKIP'}  ${String(s.n).padStart(2)} ${s.name}${s.result === 'FAIL' ? `\n        ${s.why}` : s.result === 'PASS' ? '' : `  (${s.result})`}`);
const passed = report.steps.filter((s) => s.result === 'PASS').length;
console.log(`${passed}/${report.steps.length} passed in ${report.seconds} s`);
console.log(`\n--- Tauri commands answered through the real IPC (${Object.keys(report.ipc).length})`);
console.log(Object.entries(report.ipc).sort().map(([k, v]) => `${k} ${v.ok}${v.error ? ` (+${v.error} errors)` : ''}`).join(', ') || '(none seen)');
if (report.model) console.log(`\n--- model requests: ${report.model.requests} (Anthropic format ${report.model.by_protocol.anthropic}, OpenAI format ${report.model.by_protocol.openai}); key scan over ${report.model.key_scan?.files ?? 0} files`);
console.log(`\n--- webview console (${report.console.length})`);
for (const c of report.console.slice(0, 20)) console.log(`${c.level}: ${c.text}`);
if (report.findings.length) { console.log('\n--- findings'); for (const f of report.findings) console.log(`- ${f}`); }
if (crash) console.log(`\nThe script itself failed: ${crash?.message ?? crash}`);
if (left.length) console.log(`\nCould not remove: ${left.join(', ')}`);
console.log(`\nScreenshots: ${shots}${flag('keep') ? `\nKept: ${data} and ${repo}` : ''}`);
process.exit(crash || left.length || passed !== report.steps.length ? 1 : 0);
