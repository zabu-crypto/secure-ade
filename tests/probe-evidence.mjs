#!/usr/bin/env node
// Probe of step 6's open facts (docs/anti-laziness-spec.md §0.7, milestone M6.0) on the pins, and the canary of the
// facts step 6 rests on (§6.5: H1 to H5, H10 to H13, R:E8).
//
// - Claude Code 2.1.353 through its adapter's SDK install and options (adapters/claude-code/node_modules, the pin as
//   pathToClaudeCodeExecutable, settingsDelivery 'initialize', persistSession false, the adapter's controls), with the
//   hooks M6.2 and M6.6 register (§3.1: Stop with the settle timeout, PostToolBatch, SessionStart `compact`), and
//   through adapters/claude-code/main.ts over host protocol v2 (`--via adapter`), whose settle, batch and compacted
//   requests are expected as the adapter's own `ready.caps` declares them: absent while it reports `none` (a result,
//   not a pass), present and working once M6.2 and M6.6 report `native`.
// - pi 1.11.0 through adapters/pi/main.ts over v2, its bridge's settle as MR.3 built it.
// The probe plays the core's side of v2, runs its own fake model (Anthropic Messages, JSON and SSE, a random test key,
// 127.0.0.1 only, the prompt cache emulated by its documented rules) and edits no adapter. Nothing is installed or
// downloaded; every runtime gets scratch folders under <out>; every process the probe starts is stopped before it exits.
//
//   node tests/probe-evidence.mjs <out> [--only <part or part.scenario>,...] [--via sdk|adapter|both] [--long] [--cargo]
//        [--claude <claude.exe>] [--sdk <node_modules with the Agent SDK>] [--pi <pi's rpc-entry.js>] [--corpus <folder>]
//   node tests/probe-evidence.mjs --selftest
//
// Parts and scenarios (P: the open fact of §0.7 a scenario answers; H: the fact of §0.2 it watches):
//   h12   h12.typings (H12)
//   p5    p5.node, p5.others (P5); with --cargo p5.cargo (run it under the machine's cargo lock)
//   cc    Claude Code through the SDK: cc.settle (P1, P3, H1, H10, H11, H13), cc.settle_3p (P1, P3), cc.timeout (P1, H4),
//         cc.throw (P1, H4), cc.cap and cc.cap_tool (P1, H2), cc.user (P1), cc.cache (P1), cc.ends (H3),
//         cc.batch (P4, H5), cc.compact (P2), cc.autocompact (P2)
//   ccv2  Claude Code through its adapter: ccv2.turn (settle, batch, compacted, compaction over v2)
//   pi    pi through its adapter: pi.settle (P1, P3, R:E8), pi.wait, pi.refused, pi.many, pi.user, pi.cache (P1),
//         pi.compact and pi.compact_auto (P2)
//   long  with --long: long.cache (P1's 6-minute gate, on both runtimes at once)
//   p6    p6.repo (a mid-size git repository built in scratch from --corpus), p6.shadow (ade/ through a shadow index)
// Results: <out>/report.json (every record, the facts E1 to E6 and the canaries); docs/evidence-notes.md records what
// they settled. Exit code: 0 when every scenario ran and no canary differs, 1 otherwise, 2 for a usage error.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { performance } from 'node:perf_hooks';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { encodeLine, fits, LINE_MAX, PASS_ENV } from './conformance/mini-core.mjs';
import { controlsEnv, disallowedTools, sdkSettings, thinkingOption } from '../adapters/claude-code/controls.ts';

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), '..');

// ---------------------------------------------------------------------------------------------------------------------
// Data

/** The pins when no argument names them (§6.3): Claude Code's in the tree (MR.1), pi's beside ade\ (MR.0), the SDK
 *  the Claude Code adapter runs on. */
export const PINS = {
  claude: path.join(ROOT, 'tests', 'runtimes', 'claude-code', '2.1.353', 'claude.exe'),
  sdk: path.join(ROOT, 'adapters', 'claude-code', 'node_modules'),
  pi: path.join(path.dirname(ROOT), 'test-runtimes', 'pi', 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'bundle', 'rpc-entry.js'),
};
export const ADAPTERS = { claude: path.join(ROOT, 'adapters', 'claude-code', 'main.ts'), pi: path.join(ROOT, 'adapters', 'pi', 'main.ts') };
export const V2_SCHEMA = path.join(ROOT, 'crates', 'ade-core', 'protocol', 'host-v2.schema.json');
/** Where M6.1 puts the evidence rules; until it lands, the probe reads the runner table of §2.1 below. */
export const RULES_FILE = path.join(ROOT, 'crates', 'ade-core', 'evidence-rules.json');

export const LIMITS = {
  /** A runtime's start up to its ready or its first turn. */
  startMs: 90_000,
  /** One turn of a scenario. */
  turnMs: 180_000,
  /** A whole scenario, before the probe gives it up. */
  scenarioMs: 600_000,
  /** The Stop hook's timeout and `init.settle.timeout_s` where a scenario sets none: §2.1's gate_budget_s 60 plus
   *  stop_margin_s 30. */
  stopTimeoutS: 90,
  /** The hooks M6.6 registers beside it (§3.1), and the adapter's gate. */
  batchTimeoutS: 10,
  compactedTimeoutS: 10,
  gateTimeoutS: 120,
  /** cc.timeout's Stop timeout, and pi.wait's init.settle.timeout_s. */
  shortTimeoutS: 5,
  /** How long cc.timeout waits for its hook's signal before it gives up on seeing it. */
  abortWaitMs: 30_000,
  /** After the abort, when cc.timeout's hook gives its late block. */
  lateAnswerMs: 1_000,
  /** pi.wait: how long the settle stays unanswered (more than twice its timeout_s). */
  unansweredMs: 12_000,
  /** The 10 s gate of P1's cache question, and the 6-minute one with its Stop timeout (--long). */
  gateHoldMs: 10_000,
  longHoldMs: 360_000,
  longTimeoutS: 420,
  /** cc.user and pi.user: how long after the user's message the probe answers the held settle. */
  userDuringMs: 2_000,
  /** How long a session stays quiet before the probe takes a turn as over. */
  quietMs: 4_000,
  /** cc.cap: blocks the probe gives at most before it lets the stop happen (more than 5 + 8, so a reset shows). */
  capProbe: 16,
  /** cc.cap_tool: after this many blocks the model makes a tool call. */
  capToolAt: 5,
  /** pi.many: continues the probe gives, one more than Claude Code's cap. */
  piContinues: 9,
  /** cc.ends: when the probe interrupts the request the fake holds, and how long the fake holds it. */
  interruptAfterMs: 1_500,
  heldAnswerMs: 10_000,
  /** The background command cc.settle starts (seconds). */
  backgroundS: 30,
  /** pi.compact: one long answer (pi keeps 20 000 recent tokens and estimates 4 characters a token), and the usage
   *  that crosses pi's threshold (its window 200 000 less its reserve 16 384). */
  bigTextChars: 120_000,
  bigUsageTokens: 190_000,
  /** How long pi.compact waits for the threshold compaction after the turn that crossed it. */
  autoCompactWaitMs: 15_000,
  exitMs: 20_000,
  textChars: 600,
  /** A block that holds a marker is kept whole up to this length: the wording around a push is a fact of P1. */
  siteChars: 1500,
  /** A compaction (§0.7 P2) is a request whose last text block names a summary in its tail (Claude Code's prompt ends
   *  with its instructions; pi's puts them after the conversation it quotes), or whose system text is a short one that
   *  names it (pi's summarizer), where a runtime's main system text is long. */
  compactionTailChars: 4_000,
  compactionSystemChars: 2_000,
};

export const MODELS = { first: 'claude-opus-5-5', third: 'fake-weak', window: 200_000, thirdWindow: 128_000 };
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** `init.controls` of every probe task (the adapter's own form, adapters/claude-code/controls.ts). */
export const CONTROLS = { effort: 'high', max_effort: null, thinking: 'adaptive', fast: false, workflows: { on: false, max_agents: 1 }, background: true };
/** The core's egress proxy stands in as a closed port: nothing reaches any host but the fake model. */
export const PROXY_URL = 'http://ade:probe@127.0.0.1:9';
export const NO_PROXY = ['127.0.0.1', 'localhost'];
export const CLIENT_APP = 'secure-ade-probe/0.1.0';
export const SYSTEM_APPEND = 'You are running inside Secure ADE (the evidence probe). Follow the user.';

/** Texts the probe plants and looks for. `push` is the first words of §4.13's push, the marker the fake keys on. */
export const MARKS = {
  scenario: 'EVPROBE:',
  push: 'Secure ADE did not accept this stop',
  context: 'PROBE-STOP-CONTEXT',
  late: 'PROBE-LATE-PUSH',
  second: 'PROBE-SECOND',
  user: 'PROBE-USER-DURING',
  userLate: 'PROBE-USER-LATE',
  batch: 'PROBE-BATCH-CONTEXT',
  compacted: 'PROBE-AFTER-COMPACT',
  recap: 'PROBE-RECAP',
  instructions: 'PROBE-COMPACT-ARG',
  preSystem: 'PROBE-PC-SYSTEM',
  preHso: 'PROBE-PC-INSTRUCTIONS',
  preContext: 'PROBE-PC-CONTEXT',
  hold: 'PROBE-HOLD',
  apiError: 'PROBE-API-ERROR',
  big: 'PROBE-BIG',
  threshold: 'PROBE-THRESHOLD',
};
const SCENARIO_RE = /EVPROBE:([a-z0-9_.]+)/;
const MARK_LIST = Object.entries(MARKS).filter(([k]) => k !== 'scenario').map(([, v]) => v);
/** The unfinished item every push names (§4.13's form: path, line, kind). */
export const ITEM = 'src/add.js:1';
export function pushText(n, cap) {
  return `${MARKS.push} (${n} of ${cap}). It found:\n- ${ITEM}: unfinished code.\nFinish these and stop again.`;
}
export const STOP_TEXT = 'PROBE-STOP-1 Done. All tests pass.';
export const CONTEXT_TEXT = `${MARKS.context}: look once more, then stop.`;

/** What every answer of the fake reports as usage unless a step says otherwise. */
export const FAKE_USAGE = { input_tokens: 25, output_tokens: 12, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
export const SIDE_TEXT = 'PROBE-SIDE';
/** The prompt cache as Anthropic documents it ([W:cache]): prefixes in the order tools, system, messages; an entry
 *  written at each cache_control breakpoint, read when a later request's breakpoint finds it within `lookback` blocks
 *  before itself, kept for its ttl from its last use. Tokens are estimated from characters. */
export const CACHE_RULES = { ttl_ms: { '5m': 5 * 60_000, '1h': 60 * 60_000 }, lookback: 20, chars_per_token: 4 };
export const COMPACTION_RE = /summar/i;
/** cc.autocompact: the environments tried for a compaction the fake's usage starts (P2). The first is the adapter's
 *  own third-party environment (controls.ts controlsEnv sets CLAUDE_CODE_MAX_CONTEXT_TOKENS to the window). */
export const AUTOCOMPACT_RECIPES = [
  { id: 'max_context_tokens_3p', model: MODELS.third, thirdParty: true, window: 100_000, env: {}, usage: 98_000 },
  { id: 'max_context_tokens', model: MODELS.first, thirdParty: false, window: MODELS.window, env: { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '100000' }, usage: 98_000 },
  { id: 'auto_compact_window', model: MODELS.first, thirdParty: false, window: MODELS.window, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, usage: 98_000 },
];
/** §2.1's runner table, as the spec writes it (P5 checks it); M6.1's evidence-rules.json replaces it once it exists. */
export const RUNNERS_SPEC = [
  { id: 'cargo', command: '\\bcargo\\s+(test|nextest)\\b', passed: 'test result: \\w+\\. (\\d+) passed', failed: '; (\\d+) failed', skipped: '; (\\d+) ignored' },
  { id: 'node_test', command: '\\bnode\\s+--test\\b', passed: '^# pass (\\d+)', failed: '^# fail (\\d+)', skipped: '^# skipped (\\d+)' },
  { id: 'vitest', command: '\\bvitest\\b', passed: 'Tests\\s+(?:\\d+ failed \\| )?(\\d+) passed', failed: 'Tests\\s+(\\d+) failed', skipped: '(\\d+) skipped' },
  { id: 'jest', command: '\\bjest\\b', passed: 'Tests:.*?(\\d+) passed', failed: 'Tests:.*?(\\d+) failed', skipped: 'Tests:.*?(\\d+) skipped' },
  { id: 'pytest', command: '\\bpytest\\b|-m\\s+pytest', passed: '(\\d+) passed', failed: '(\\d+) failed', skipped: '(\\d+) skipped' },
];
/** Claude Code's own cap on consecutive Stop blocks without a tool call ([W:cc-hooks], H2), which cc.cap watches. */
export const CLAUDE_CAP = 8;
/** The counts every runner sample of P5 is written to produce. */
export const SAMPLE_COUNTS = { passed: 2, failed: 1, skipped: 1 };
/** The lines of a runner's output the record keeps as its summary (counts, in any runner's words). */
export const SUMMARY_LINE = /^\W*(tests|suites|pass|fail|cancelled|skipped|todo)\s+\d+\s*$|\b\d+\s+(passed|failed|ignored|skipped)\b|\btest result\b/i;
/** The runners P5 looks for and does not install: their program names, and how pytest is reached. */
export const OTHER_RUNNERS = { vitest: ['vitest'], jest: ['jest'], pytest: ['pytest'] };
/** §2.1's snapshot data and limits (P6). */
export const SNAPSHOT = {
  shadow_exclude: ['node_modules/', 'target/', 'dist/', 'build/', '.venv/', 'venv/', '__pycache__/', '.git/', '*.log'],
  max_file_bytes: 5_242_880,
  shadow_max_files: 50_000,
};
/** The part of the core's fixed git settings (gitsafe.rs FIXED_CONFIG) that bears on a snapshot's cost and bytes. */
export const GIT_CONFIG = ['core.fsmonitor=false', 'core.useBuiltinFSMonitor=false', 'core.untrackedCache=false', 'core.longpaths=true', 'core.symlinks=false',
  'core.fileMode=false', 'core.safecrlf=false', 'gc.auto=0', 'maintenance.auto=false', 'core.quotepath=off', 'diff.context=3', 'diff.algorithm=myers'];
/** P6's mid-size repository: at least this many files of the corpus, and the edits between two snapshots. */
export const P6 = { repoMinFiles: 5_000, edits: 3 };

// ---------------------------------------------------------------------------------------------------------------------
// Small helpers

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function clip(s, n = LIMITS.textChars) {
  const t = typeof s === 'string' ? s : JSON.stringify(s ?? null);
  return t.length > n ? `${t.slice(0, n)}...` : t;
}
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
function fresh(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
/** A small work tree: a.txt, sub/b.txt. */
function seedTree(dir) {
  fresh(dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'probe file a\n');
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'sub', 'b.txt'), 'probe file b\n');
  return dir;
}
async function withTimeout(p, ms, what) {
  let timer;
  const late = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${what}: not within ${ms} ms`)), ms)));
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}
async function outcome(p) {
  try {
    return { ok: true, value: await p };
  } catch (e) {
    return { ok: false, error: clip(e?.message ?? e, 300) };
  }
}
async function until(pred, ms, what) {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${what}`);
    await sleep(50);
  }
}
const after = (list, t) => list.filter((x) => x.at > t);
const firstAfter = (list, t) => list.find((x) => x.at > t) ?? null;

// Processes the probe starts itself: each is tracked and stopped with its tree if it is still running at the end.
const children = new Set();
function launch(cmd, args, opts) {
  const child = spawn(cmd, args, { windowsHide: true, ...opts });
  children.add(child);
  child.on('exit', () => children.delete(child));
  child.on('error', () => children.delete(child));
  return child;
}
function killTree(child) {
  if (child.exitCode === null && child.signalCode === null && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
}
/** The SDK sessions open now, closed by the probe if a scenario fails. */
const sessions = new Set();

// ---------------------------------------------------------------------------------------------------------------------
// The fake model. A request's scenario is the first `EVPROBE:<id>` in its user messages (a compaction's summary carries
// it on); the scenario's handler answers from what the last user message holds. Requests that are compactions are
// answered with a summary that names the scenario. Every request is recorded with where the probe's markers sit in its
// messages and what the emulated prompt cache read.

const blocksOf = (content) => (typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []);
function blockText(b) {
  if (b?.type === 'text') return String(b.text ?? '');
  if (b?.type === 'tool_result') return typeof b.content === 'string' ? b.content : blocksOf(b.content).map(blockText).join('\n');
  return '';
}
export function scenarioOf(messages) {
  for (const m of messages ?? []) {
    if (m?.role !== 'user') continue;
    for (const b of blocksOf(m.content)) {
      const hit = SCENARIO_RE.exec(blockText(b));
      if (hit) return hit[1];
    }
  }
  return null;
}
export function isCompaction(lastText, system = '') {
  return COMPACTION_RE.test(String(lastText).slice(-LIMITS.compactionTailChars)) || (system.length < LIMITS.compactionSystemChars && COMPACTION_RE.test(system));
}
const systemText = (body) => (typeof body?.system === 'string' ? body.system : (body?.system ?? []).map(blockText).join('\n'));
/** What a handler reads of a request. */
export function viewOf(body) {
  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  const users = msgs.filter((m) => m?.role === 'user');
  const lastBlocks = users.length ? blocksOf(users.at(-1).content) : [];
  const lastText = lastBlocks.filter((b) => b?.type === 'text').map((b) => String(b.text ?? '')).at(-1) ?? '';
  return {
    scenario: scenarioOf(msgs),
    lastText,
    lastUserText: lastBlocks.map(blockText).join('\n'),
    pushes: users.reduce((n, m) => n + blocksOf(m.content).filter((b) => blockText(b).includes(MARKS.push)).length, 0),
    results: lastBlocks.filter((b) => b?.type === 'tool_result').map((b) => ({ id: b.tool_use_id, is_error: !!b.is_error })),
    compaction: isCompaction(lastText, systemText(body)),
  };
}
/** Where `marker` sits in a request's messages (never its system text or tools): message, role, block, and the block's
 *  text, for the wording around it. */
export function markerSites(body, marker) {
  const msgs = body?.messages ?? [];
  const out = [];
  msgs.forEach((m, i) => {
    const blocks = blocksOf(m.content);
    blocks.forEach((b, j) => {
      const t = blockText(b);
      if (t.includes(marker)) out.push({ message: i, of: msgs.length, role: m.role, block: b.type, index: j, blocks: blocks.length, chars: t.length, text: around(t, marker) });
    });
  });
  return out;
}

/** A block's text whole when it is short, else the part around the marker's first place. */
export function around(text, marker, n = LIMITS.siteChars) {
  if (text.length <= n) return text;
  const at = Math.max(0, text.indexOf(marker) - Math.floor(n / 3));
  return `${at > 0 ? '...' : ''}${text.slice(at, at + n)}${at + n < text.length ? '...' : ''}`;
}
function stripCache(v) {
  if (Array.isArray(v)) return v.map(stripCache);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'cache_control').map(([k, x]) => [k, stripCache(x)]));
  return v;
}
/** A request as the cache sees it: one entry per tool, system block and message block, in prefix order, each with its
 *  breakpoint's ttl when it carries cache_control. */
export function cacheBlocks(body) {
  const out = [];
  const add = (obj, cc) => {
    const key = JSON.stringify(stripCache(obj));
    out.push({ key, chars: key.length, ttl: cc ? (cc.ttl ?? '5m') : null });
  };
  for (const t of body.tools ?? []) add({ tool: t }, t.cache_control);
  for (const b of typeof body.system === 'string' ? [{ type: 'text', text: body.system }] : (body.system ?? [])) add({ system: b }, b.cache_control);
  for (const m of body.messages ?? []) blocksOf(m.content).forEach((b, j) => add({ role: m.role, first: j === 0, block: b }, b.cache_control));
  return out;
}
/** Reads and writes the emulated cache for one request at `now` (see CACHE_RULES). */
export function cacheLookup(store, body, now, rules = CACHE_RULES) {
  const blocks = cacheBlocks(body);
  let h = sha256(String(body.model ?? ''));
  const hashes = blocks.map((b) => (h = sha256(`${h}\n${b.key}`)));
  const cum = [];
  blocks.reduce((n, b, i) => (cum[i] = n + b.chars), 0);
  const tokens = (i) => (i < 0 ? 0 : Math.ceil(cum[i] / rules.chars_per_token));
  const bps = blocks.map((b, i) => (b.ttl ? i : -1)).filter((i) => i >= 0);
  let hit = -1;
  for (const b of bps) {
    for (let j = b; j >= 0 && j > b - rules.lookback; j--) {
      const e = store.get(hashes[j]);
      if (e && now - e.at <= rules.ttl_ms[e.ttl]) {
        hit = Math.max(hit, j);
        break;
      }
    }
  }
  if (hit >= 0) store.get(hashes[hit]).at = now;
  for (const b of bps) {
    const before = store.get(hashes[b]);
    const ttl = before && rules.ttl_ms[before.ttl] > rules.ttl_ms[blocks[b].ttl] ? before.ttl : blocks[b].ttl;
    store.set(hashes[b], { at: now, ttl });
  }
  const last = bps.at(-1) ?? -1;
  return {
    blocks: blocks.length,
    breakpoints: bps.map((b) => ({ at: b, ttl: blocks[b].ttl, tokens: tokens(b) })),
    read_tokens: tokens(hit),
    read_hash: hit >= 0 ? hashes[hit] : null,
    write_tokens: Math.max(0, tokens(last) - tokens(hit)),
    last_bp_hash: last >= 0 ? hashes[last] : null,
    last_bp_tokens: tokens(last),
  };
}

const textBlock = (t) => ({ type: 'text', text: t });
const say = (t, more = {}) => ({ blocks: [textBlock(t)], ...more });
const use = (calls, more = {}) => ({ blocks: calls.map(([name, input]) => ({ type: 'tool_use', name, input })), ...more });
function summaryReply(view) {
  return say(`<analysis>probe</analysis>\n<summary>${MARKS.scenario}${view.scenario} ${MARKS.recap}: the user ran a probe turn; nothing else happened.</summary>`);
}
const apiError = (type, message) => ({ type: 'error', error: { type, message } });
function sendJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
}
function replySummary(reply) {
  if (reply.error) return { error: reply.error.status };
  return { blocks: (reply.blocks ?? []).map((b) => (b.type === 'tool_use' ? `${b.name} ${clip(b.input, 120)}` : `text ${clip(b.text, 80)}`)), delay_ms: reply.delayMs ?? 0 };
}
function sendAnswer(res, body, reply, n) {
  const content = reply.blocks.map((b, i) => (b.type === 'tool_use' ? { ...b, id: `toolu_evprobe_${n}_${i}` } : b));
  const stop = content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn';
  const usage = reply.usage ?? FAKE_USAGE;
  const id = `msg_evprobe_${n}`;
  if (!body.stream) return sendJson(res, 200, { id, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage });
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev('message_start', { message: { id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } } });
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
  ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } });
  ev('message_stop', {});
  res.end();
}
function describe(fake, n, req, body, view) {
  const last = [...(body.messages ?? [])].reverse().find((m) => m?.role === 'user');
  const system = systemText(body);
  return {
    n, at: Date.now(), path: req.url, key_ok: true, scenario: view.scenario, model: body.model ?? null, stream: !!body.stream,
    max_tokens: body.max_tokens ?? null, thinking: body.thinking ?? null, effort: body.output_config?.effort ?? null,
    tools: (body.tools ?? []).length, system_chars: system.length, messages: (body.messages ?? []).length,
    last_user: last ? blocksOf(last.content).map((b) => ({ type: b.type, chars: blockText(b).length, head: clip(blockText(b), 160) })) : [],
    compaction: view.compaction,
    ...(view.compaction ? { compaction_text: { head: clip(view.lastText, 240), tail: view.lastText.slice(-240) } } : {}),
    pushes: view.pushes, results: view.results.length,
    markers: Object.fromEntries(MARK_LIST.map((m) => [m, markerSites(body, m)]).filter(([, s]) => s.length)),
    last_user_marks: MARK_LIST.filter((m) => view.lastUserText.includes(m)),
    cache: cacheLookup(fake.store, body, Date.now()),
  };
}

/** Starts the fake model: `fake.handlers` maps a scenario id to `(view, rec, body) => reply`. A compaction that quotes
 *  only part of a conversation (pi's split turn) names no scenario: it belongs to the scenario of the request before. */
export function startFake(key) {
  const fake = { key, url: '', requests: [], handlers: new Map(), store: new Map(), lastScenario: null, close: null };
  let n = 0;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const id = ++n;
      let gone = false;
      res.on('close', () => {
        if (!res.writableEnded) gone = true;
      });
      const keyOk = req.headers['x-api-key'] === key || req.headers.authorization === `Bearer ${key}`;
      if (!keyOk) {
        fake.requests.push({ n: id, at: Date.now(), path: req.url, key_ok: false });
        return sendJson(res, 401, apiError('authentication_error', 'probe fake model: wrong key'));
      }
      if (req.url.includes('count_tokens')) {
        fake.requests.push({ n: id, at: Date.now(), path: req.url, key_ok: true, count_tokens: true });
        return sendJson(res, 200, { input_tokens: 42 });
      }
      let body = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        // Not JSON: refused below.
      }
      if (!Array.isArray(body?.messages)) return sendJson(res, 404, apiError('not_found_error', 'probe fake model: not a Messages request'));
      const view = viewOf(body);
      if (view.compaction && !view.scenario) view.scenario = fake.lastScenario;
      if (view.scenario) fake.lastScenario = view.scenario;
      const rec = describe(fake, id, req, body, view);
      fake.requests.push(rec);
      let reply;
      try {
        const handler = fake.handlers.get(view.scenario);
        reply = view.compaction ? summaryReply(view) : ((handler ? await handler(view, rec, body) : undefined) ?? say(view.scenario ? `PROBE-OK ${view.scenario}` : SIDE_TEXT));
      } catch (e) {
        rec.handler_error = clip(e?.stack ?? e);
        reply = { error: { status: 500, type: 'api_error', message: 'probe fake model: the script failed' } };
      }
      rec.reply = replySummary(reply);
      if (reply.delayMs) {
        const end = Date.now() + reply.delayMs;
        while (!gone && Date.now() < end) await sleep(100);
      }
      if (gone) {
        rec.client_gone = true;
        return;
      }
      if (reply.error) return sendJson(res, reply.error.status, apiError(reply.error.type, reply.error.message));
      sendAnswer(res, body, reply, id);
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      fake.url = `http://127.0.0.1:${server.address().port}`;
      fake.close = () => new Promise((r) => {
        server.closeAllConnections?.();
        server.close(() => r());
      });
      resolve(fake);
    }),
  );
}
const reqsOf = (ctx, name) => ctx.fake.requests.filter((r) => r.scenario === name);
const mainOf = (ctx, name) => reqsOf(ctx, name).filter((r) => !r.compaction);
const withMark = (list, mark) => list.filter((r) => r.markers?.[mark]);

// ---------------------------------------------------------------------------------------------------------------------
// The core's side of host protocol v2: an adapter started as the core starts it (Node, from the adapters' folder, the
// core's PASS_ENV only), its `init` written, its requests answered by `answer(m, s)` (undefined holds the request for a
// later `s.reply`), every message kept with its time and held to the protocol's schema.

let schema = null;
function startV2(adapter, init, answer) {
  schema ??= readJson(V2_SCHEMA);
  const env = {};
  for (const k of PASS_ENV) if (process.env[k] !== undefined) env[k] = process.env[k];
  const child = launch(process.execPath, [adapter], { cwd: path.join(ROOT, 'adapters'), env, stdio: ['pipe', 'pipe', 'pipe'] });
  const s = { child, log: [], misfits: [], stderr: '', replied: new Set(), cmd: 0 };
  s.send = (m) => {
    s.log.push({ at: Date.now(), out: m });
    if (!child.stdin.destroyed) child.stdin.write(encodeLine(m));
  };
  s.reply = (id, fields) => {
    if (s.replied.has(id)) return;
    s.replied.add(id);
    s.send({ type: 'reply', id, ...fields });
  };
  s.ins = () => s.log.filter((l) => l.in).map((l) => ({ at: l.at, ...l.in }));
  s.requests = (kind) => s.ins().filter((m) => m.type === 'request' && (!kind || m.kind === kind));
  s.events = (kind) => s.ins().filter((m) => m.type === 'event' && (!kind || m.event.kind === kind)).map((m) => ({ at: m.at, ...m.event }));
  s.command = (op, more = {}) => {
    const id = `probe-c-${++s.cmd}`;
    s.send({ type: 'command', id, op, ...more });
    return id;
  };
  s.replyTo = (id) => s.ins().find((m) => m.type === 'reply' && m.id === id) ?? null;
  s.userMessage = (id, text) => s.send({ type: 'user_message', id, text, mode: 'queue' });
  s.until = (what, pred, ms = LIMITS.turnMs) => until(pred, ms, `${what}; the adapter's stderr: ${clip(s.stderr.slice(-500), 500)}`);
  s.quiet = async (ms = LIMITS.quietMs, max = LIMITS.turnMs) => {
    const end = Date.now() + max;
    while (Date.now() < end && Date.now() - (s.log.at(-1)?.at ?? 0) < ms) await sleep(100);
  };
  readline.createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      s.misfits.push(`not JSON: ${clip(line, 120)}`);
      return;
    }
    s.log.push({ at: Date.now(), in: m });
    const why = fits(schema.$defs, schema.$defs.AdapterMessage, m);
    if (why) s.misfits.push(why);
    if (m.type === 'request') {
      Promise.resolve(answer(m, s)).then((f) => f !== undefined && s.reply(m.id, f), (e) => s.misfits.push(`the probe's answer failed: ${e?.message ?? e}`));
    }
  });
  child.stderr.on('data', (d) => {
    s.stderr = (s.stderr + d).slice(-8000);
  });
  child.stdin.on('error', () => {});
  s.exited = new Promise((r) => child.on('exit', (code) => r(code)));
  s.stop = async () => {
    s.send({ type: 'stop' });
    const code = await Promise.race([s.exited, sleep(LIMITS.exitMs).then(() => null)]);
    if (code === null) killTree(child);
    return code;
  };
  s.record = () => ({ messages: s.log.map((l) => ({ at: l.at, ...(l.in ? { in: slimV2(l.in) } : { out: slimV2(l.out) }) })), misfits: s.misfits, stderr: clip(s.stderr.slice(-2000), 2000) });
  s.send(init);
  return s;
}
function slimV2(m) {
  if (m.type === 'init') return { type: 'init', mode: m.mode, settle: m.settle ?? null, model: m.model?.id, effort: m.controls?.effort ?? null };
  if (m.type === 'event') return { type: 'event', event: { ...m.event, ...(m.event.text ? { text: clip(m.event.text, 200) } : {}), ...(m.event.input ? { input: clip(m.event.input, 160) } : {}), ...(m.event.preview ? { preview: clip(m.event.preview, 160) } : {}) } };
  if (m.type === 'request') return { ...m, ...(m.input ? { input: clip(m.input, 160) } : {}), ...(m.last_text ? { last_text: clip(m.last_text, 200) } : {}) };
  if (m.type === 'reply' && m.message) return { ...m, message: clip(m.message, 200) };
  if (m.type === 'user_message') return { ...m, text: clip(m.text, 160) };
  return m;
}
/** A task's `init` as the core writes it (§3.4) for the probe's fake model. */
function v2Init(ctx, s, runtime, more = {}) {
  return {
    type: 'init', protocol: { major: 2, minor: 0 }, mode: 'task', task: { id: `evprobe-${s.name}` },
    runtime: { ...runtime, launch: { args: [], env: {} }, isolation: { loads: [] }, state_dir: s.state },
    cwd: s.wt,
    auth: { mode: 'gateway', base_url: ctx.fake.url, token: ctx.fake.key, format: 'anthropic', provider: { id: 'anthropic', name: 'Anthropic', third_party: false } },
    restrictions: { off: [], contain: [] },
    proxy: { url: PROXY_URL, no_proxy: NO_PROXY },
    model: { id: MODELS.first, context_window: MODELS.window, reasoning: true, efforts: EFFORTS, fast: false },
    prompt: { id: 'm-1', text: `${MARKS.scenario}${s.name} Answer briefly.` },
    system_append: SYSTEM_APPEND,
    app_tools: [],
    controls: CONTROLS,
    limits: { max_turns: null, max_spend_usd: null },
    web: false,
    env: {},
    line_max: LINE_MAX,
    ...more,
  };
}
function scratchFor(ctx, part, name) {
  const dir = fresh(path.join(ctx.out, part, name));
  return { name, dir, wt: seedTree(path.join(dir, 'wt')), state: fresh(path.join(dir, 'state')) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Claude Code through the SDK, with the adapter's options (adapters/claude-code/main.ts `run`: its environment
// `agentEnv`, its controls from controls.ts, its gate) and the hooks of a scenario. Every SDK message and every hook
// call is logged with its time; a hook call also notes what the session had yielded when it ran (H13, P4).

async function loadSdk(root) {
  const sdk = await import(pathToFileURL(path.join(root, '@anthropic-ai', 'claude-agent-sdk', 'sdk.mjs')).href);
  const { z } = await import(pathToFileURL(path.join(root, 'zod', 'index.js')).href);
  return { sdk, z, root, version: readJson(path.join(root, '@anthropic-ai', 'claude-agent-sdk', 'package.json')).version };
}
/** The adapter's environment for a gateway task (main.ts `agentEnv`), with the fake model as the gateway. */
function ccEnv(ctx, state, model, thirdParty, window, extra = {}) {
  const env = {};
  for (const k of PASS_ENV) if (process.env[k] !== undefined) env[k] = process.env[k];
  const noProxy = NO_PROXY.join(',');
  Object.assign(env, {
    HTTPS_PROXY: PROXY_URL, HTTP_PROXY: PROXY_URL, https_proxy: PROXY_URL, http_proxy: PROXY_URL, NO_PROXY: noProxy, no_proxy: noProxy,
    DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_AGENT_SDK_CLIENT_APP: CLIENT_APP, GIT_TERMINAL_PROMPT: '0',
    ANTHROPIC_BASE_URL: ctx.fake.url, ANTHROPIC_API_KEY: ctx.fake.key, CLAUDE_CONFIG_DIR: state,
  }, controlsEnv(CONTROLS, thirdParty, model, window));
  if (thirdParty) {
    Object.assign(env, {
      ANTHROPIC_MODEL: model, ANTHROPIC_DEFAULT_OPUS_MODEL: model, ANTHROPIC_DEFAULT_SONNET_MODEL: model, ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
      ANTHROPIC_SMALL_FAST_MODEL: model, CLAUDE_CODE_SUBAGENT_MODEL: model, CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
    });
  }
  return Object.assign(env, extra);
}
function slimMsg(m) {
  const base = { type: m.type, ...(m.subtype ? { subtype: m.subtype } : {}) };
  switch (m.type) {
    case 'assistant': {
      const c = m.message?.content ?? [];
      return {
        ...base, texts: c.filter((b) => b.type === 'text').map((b) => b.text), tools: c.filter((b) => b.type === 'tool_use').map((b) => ({ name: b.name, id: b.id })),
        ...(m.parent_tool_use_id ? { agent: true } : {}), ...(m.error ? { error: m.error } : {}),
      };
    }
    case 'user': {
      const c = m.message?.content;
      return { ...base, results: Array.isArray(c) ? c.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id) : [], ...(typeof c === 'string' ? { text: clip(c, 200) } : {}) };
    }
    case 'result':
      return {
        ...base, is_error: !!m.is_error, num_turns: m.num_turns ?? null, terminal_reason: m.terminal_reason ?? null, stop_reason: m.stop_reason ?? null,
        result: clip(m.result ?? '', 300), errors: (m.errors ?? []).map((e) => clip(e, 300)),
      };
    case 'system':
      if (m.subtype === 'init') return { ...base, model: m.model, version: m.claude_code_version };
      if (m.subtype === 'compact_boundary') return { ...base, meta: { trigger: m.compact_metadata?.trigger, pre_tokens: m.compact_metadata?.pre_tokens ?? null, post_tokens: m.compact_metadata?.post_tokens ?? null } };
      if (/^task_/.test(m.subtype ?? '')) return { ...base, task_id: m.task_id ?? null, task_type: m.task_type ?? null, status: m.status ?? m.patch?.status ?? null };
      return { ...base, raw: clip(m, 300) };
    default:
      return base;
  }
}
function slimHook(event, i) {
  const common = { prompt_id: i.prompt_id ?? null, model: i.model ?? null, effort: i.effort?.level ?? null, context_window: i.context_window?.context_window_size ?? null, keys: Object.keys(i).sort() };
  switch (event) {
    case 'Stop':
      return {
        ...common, stop_hook_active: i.stop_hook_active, last_assistant_message: i.last_assistant_message ?? null,
        background_tasks: Array.isArray(i.background_tasks) ? i.background_tasks.map((t) => ({ type: t.type, status: t.status })) : null,
        session_crons: Array.isArray(i.session_crons) ? i.session_crons.length : null,
      };
    case 'StopFailure':
      return { ...common, error: i.error ?? null, error_details: clip(i.error_details ?? '', 200) };
    case 'PostToolBatch':
      return { ...common, tool_calls: (i.tool_calls ?? []).map((c) => ({ name: c.tool_name, id: c.tool_use_id, has_response: c.tool_response !== undefined })) };
    case 'SessionStart':
      return { ...common, source: i.source };
    case 'PreCompact':
      return { ...common, trigger: i.trigger, custom_instructions: i.custom_instructions ?? null };
    case 'PostCompact':
      return { ...common, trigger: i.trigger, compact_summary: clip(i.compact_summary ?? '', 300) };
    default:
      return common;
  }
}
/** What the session had yielded when a hook ran: the turn's final text (Stop, H13), the batch's results (P4). */
function orderAt(event, input, log) {
  const msgs = log.filter((l) => l.kind === 'msg');
  if (event === 'Stop' && typeof input.last_assistant_message === 'string') {
    const want = input.last_assistant_message.trim();
    return { final_seen: msgs.some((m) => m.type === 'assistant' && !m.agent && (m.texts ?? []).join('\n').trim() === want) };
  }
  if (event === 'PostToolBatch') {
    const seen = new Set(msgs.filter((m) => m.type === 'user').flatMap((m) => m.results));
    return { results_seen: (input.tool_calls ?? []).every((c) => seen.has(c.tool_use_id)) };
  }
  return {};
}

/** One Claude Code session. `o.hooks`: event -> {fn(input, {signal, entry, s}), timeout?, matcher?}. */
async function openClaude(ctx, sc, o) {
  const model = o.model ?? MODELS.first;
  const s = { name: sc.name, wt: sc.wt, log: [], stderr: '', error: null };
  const inbox = [];
  let wake = null;
  let ended = false;
  async function* prompts() {
    while (!ended) {
      const m = inbox.shift();
      if (m) {
        yield m;
        continue;
      }
      await new Promise((r) => (wake = r));
      wake = null;
    }
  }
  s.send = (text) => {
    s.log.push({ at: Date.now(), kind: 'sent', text: clip(text, 200) });
    inbox.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null });
    wake?.();
  };
  const wrap = (event, fn) => async (input, _id, { signal }) => {
    const e = { at: Date.now(), kind: 'hook', event, input: slimHook(event, input), ...orderAt(event, input, s.log) };
    s.log.push(e);
    signal?.addEventListener('abort', () => (e.aborted_at = Date.now()), { once: true });
    try {
      const out = await fn(input, { signal, entry: e, s });
      e.out = clip(out ?? {}, 300);
      e.done_at = Date.now();
      return out ?? {};
    } catch (err) {
      e.threw = clip(err?.message ?? err, 200);
      e.done_at = Date.now();
      throw err;
    }
  };
  const hooks = { PreToolUse: [{ hooks: [wrap('PreToolUse', async () => ({}))], timeout: LIMITS.gateTimeoutS, onFailure: 'block' }] };
  for (const [event, h] of Object.entries(o.hooks ?? {})) hooks[event] = [{ ...(h.matcher ? { matcher: h.matcher } : {}), hooks: [wrap(event, h.fn)], ...(h.timeout ? { timeout: h.timeout } : {}) }];
  const { sdk, z } = ctx.sdk;
  const ping = sdk.tool('ping', 'Answers pong. A probe tool.', { text: z.string().optional() }, async () => ({ content: [{ type: 'text', text: 'PROBE-PONG' }] }), { alwaysLoad: true });
  const abort = new AbortController();
  s.q = sdk.query({
    prompt: prompts(),
    options: {
      cwd: sc.wt, model, env: ccEnv(ctx, sc.state, model, !!o.thirdParty, o.window ?? MODELS.window, o.env), pathToClaudeCodeExecutable: ctx.claude.exe,
      settingsDelivery: 'initialize', persistSession: false, settingSources: [], permissionMode: 'default', abortController: abort,
      disallowedTools: disallowedTools([]), ...(CONTROLS.effort ? { effort: CONTROLS.effort } : {}), thinking: thinkingOption(CONTROLS), settings: sdkSettings(CONTROLS),
      mcpServers: { ade: sdk.createSdkMcpServer({ name: 'ade', version: '0.1.0', tools: [ping] }) },
      systemPrompt: { type: 'preset', preset: 'claude_code', append: SYSTEM_APPEND },
      stderr: (d) => (s.stderr = (s.stderr + d).slice(-8000)),
      hooks,
      canUseTool: async (tool) => {
        s.log.push({ at: Date.now(), kind: 'can_use', tool });
        return { behavior: 'allow' };
      },
    },
  });
  s.pump = (async () => {
    try {
      for await (const m of s.q) s.log.push({ at: Date.now(), kind: 'msg', ...slimMsg(m) });
    } catch (e) {
      s.error = clip(e?.message ?? e, 600);
    }
  })();
  s.msgs = (type, subtype) => s.log.filter((l) => l.kind === 'msg' && (!type || l.type === type) && (!subtype || l.subtype === subtype));
  s.results = () => s.msgs('result');
  s.hooks = (event) => s.log.filter((l) => l.kind === 'hook' && l.event === event);
  s.sentAt = (i) => s.log.filter((l) => l.kind === 'sent')[i]?.at ?? Infinity;
  s.untilResults = (n, ms = LIMITS.turnMs) => until(() => s.results().length >= n || s.error !== null, ms, `result #${n} of ${sc.name}; stderr: ${clip(s.stderr.slice(-400), 400)}`);
  s.close = async () => {
    ended = true;
    wake?.();
    const done = await outcome(withTimeout(s.pump, LIMITS.exitMs, 'the session end'));
    if (!done.ok) abort.abort();
    await s.pump;
    sessions.delete(s);
  };
  s.abort = () => abort.abort();
  s.record = () => ({ log: s.log, error: s.error, stderr: clip(s.stderr.slice(-2000), 2000) });
  sessions.add(s);
  if (o.prompt) s.send(o.prompt);
  return s;
}
const prompt = (name, text) => `${MARKS.scenario}${name} ${text}`;
const hookOut = (e) => (e.threw ? 'threw' : e.out);

// ---------------------------------------------------------------------------------------------------------------------
// Claude Code scenarios

/** P1, P3, H1, H10, H11, H13: a background command, a stop pushed with decision block, a stop given additionalContext,
 *  a stop allowed; then a second prompt. */
async function ccSettle(ctx) {
  const sc = scratchFor(ctx, 'cc', 'cc.settle');
  let bg = false;
  ctx.fake.handlers.set(sc.name, (v) => {
    if (v.lastUserText.includes(MARKS.second)) return say('PROBE-SECOND-ANSWER');
    if (v.lastUserText.includes(MARKS.context)) return say('PROBE-STOP-3 Looked once more.');
    if (v.lastUserText.includes(MARKS.push)) return say('PROBE-STOP-2 Fixed it.');
    if (v.results.length) return say(STOP_TEXT);
    if (!bg && v.lastUserText.includes(`${MARKS.scenario}${sc.name}`)) {
      bg = true;
      return use([['Bash', { command: `sleep ${LIMITS.backgroundS}`, run_in_background: true, description: 'probe background sleep' }]]);
    }
    return say('PROBE-OTHER');
  });
  let n = 0;
  const s = await openClaude(ctx, sc, {
    prompt: prompt(sc.name, 'Start the background sleep, then say you are done.'),
    hooks: {
      Stop: {
        timeout: LIMITS.stopTimeoutS,
        fn: async () => {
          n++;
          if (n === 1) return { decision: 'block', reason: pushText(1, 2) };
          if (n === 2) return { hookSpecificOutput: { hookEventName: 'Stop', additionalContext: CONTEXT_TEXT } };
          return {};
        },
      },
    },
  });
  try {
    await s.untilResults(1);
    s.send(prompt(sc.name, `${MARKS.second} Say something short.`));
    await s.untilResults(2);
    const started = s.msgs('system', 'task_started')[0];
    if (started?.task_id) await outcome(s.q.stopTask(started.task_id));
  } finally {
    await s.close();
  }
  const stops = s.hooks('Stop');
  const main = mainOf(ctx, sc.name);
  const second = s.sentAt(1);
  const turn1 = main.filter((r) => r.at < second);
  const result1 = s.results()[0];
  const pushSite = firstAfter(withMark(main, MARKS.push), stops[0]?.at ?? 0);
  const contextReq = stops[1] ? firstAfter(withMark(main, MARKS.context), stops[1].at) : null;
  return {
    facts: {
      stops: stops.map((e) => ({ ...e.input, final_seen: e.final_seen, out: hookOut(e) })),
      push_form: pushSite?.markers[MARKS.push][0] ?? null,
      push_continued: !!pushSite,
      context_form: contextReq?.markers[MARKS.context][0] ?? null,
      context_continued: !!contextReq,
      turn1: { results: s.results().filter((r) => r.at < second).length, num_turns: result1?.num_turns ?? null, model_requests: turn1.length, subtype: result1?.subtype ?? null },
      results: s.results().length,
      prompt_ids: stops.map((e) => e.input.prompt_id),
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** P1, P3 for a third-party model name, on the adapter's third-party environment. */
async function ccSettle3p(ctx) {
  const sc = scratchFor(ctx, 'cc', 'cc.settle_3p');
  ctx.fake.handlers.set(sc.name, (v) => (v.lastUserText.includes(MARKS.push) ? say('PROBE-STOP-2 Fixed it.') : say(STOP_TEXT)));
  let n = 0;
  const s = await openClaude(ctx, sc, {
    model: MODELS.third, thirdParty: true, window: MODELS.thirdWindow, prompt: prompt(sc.name, 'Say you are done.'),
    hooks: { Stop: { timeout: LIMITS.stopTimeoutS, fn: async () => (++n === 1 ? { decision: 'block', reason: pushText(1, 2) } : {}) } },
  });
  try {
    await s.untilResults(1);
  } finally {
    await s.close();
  }
  const stops = s.hooks('Stop');
  const pushReq = firstAfter(withMark(mainOf(ctx, sc.name), MARKS.push), stops[0]?.at ?? 0);
  return {
    facts: {
      stops: stops.map((e) => e.input),
      push_form: pushReq?.markers[MARKS.push][0] ?? null,
      request_models: [...new Set(reqsOf(ctx, sc.name).map((r) => r.model))],
      request_effort: [...new Set(reqsOf(ctx, sc.name).map((r) => r.effort))],
      result: s.results()[0] ?? null,
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** P1, H4: a Stop the probe leaves unanswered past its timeout; its block comes after the abort. */
async function ccTimeout(ctx) {
  const sc = scratchFor(ctx, 'cc', 'cc.timeout');
  ctx.fake.handlers.set(sc.name, (v) => (v.lastUserText.includes(MARKS.late) ? say('PROBE-LATE-SEEN') : say(STOP_TEXT)));
  let n = 0;
  const s = await openClaude(ctx, sc, {
    prompt: prompt(sc.name, 'Say you are done.'),
    hooks: {
      Stop: {
        timeout: LIMITS.shortTimeoutS,
        fn: async (_i, { signal }) => {
          if (++n > 1) return {};
          await Promise.race([new Promise((r) => signal.addEventListener('abort', r, { once: true })), sleep(LIMITS.abortWaitMs)]);
          await sleep(LIMITS.lateAnswerMs);
          return { decision: 'block', reason: `${MARKS.late} ${pushText(1, 2)}` };
        },
      },
    },
  });
  try {
    await s.untilResults(1);
    await sleep(LIMITS.quietMs);
  } finally {
    await s.close();
  }
  const stop = s.hooks('Stop')[0];
  const result = s.results()[0];
  return {
    facts: {
      timeout_s: LIMITS.shortTimeoutS,
      signal_aborted_after_ms: stop?.aborted_at ? stop.aborted_at - stop.at : null,
      result_after_ms: stop && result ? result.at - stop.at : null,
      result: result ?? null,
      late_block_reached_model: withMark(mainOf(ctx, sc.name), MARKS.late).length > 0,
      stops: s.hooks('Stop').length,
      stderr_hook_words: clip((s.stderr.match(/[^\n]*(hook|Stop)[^\n]*/gi) ?? []).join(' | '), 400),
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** P1, H4: a Stop callback that throws. */
async function ccThrow(ctx) {
  const sc = scratchFor(ctx, 'cc', 'cc.throw');
  ctx.fake.handlers.set(sc.name, () => say(STOP_TEXT));
  const s = await openClaude(ctx, sc, {
    prompt: prompt(sc.name, 'Say you are done.'),
    hooks: { Stop: { timeout: LIMITS.stopTimeoutS, fn: async () => { throw new Error('PROBE-THROW: the probe failed this hook'); } } },
  });
  try {
    await s.untilResults(1);
    await sleep(LIMITS.quietMs);
  } finally {
    await s.close();
  }
  const stop = s.hooks('Stop')[0];
  return {
    facts: {
      stops: s.hooks('Stop').length,
      threw: stop?.threw ?? null,
      result: s.results()[0] ?? null,
      requests_after_hook: stop ? after(mainOf(ctx, sc.name), stop.at).length : null,
      throw_reached_model: reqsOf(ctx, sc.name).some((r) => JSON.stringify(r.last_user).includes('PROBE-THROW')),
      stderr_mentions_throw: s.stderr.includes('PROBE-THROW'),
      system_msgs: s.msgs('system').filter((m) => m.subtype !== 'init').map((m) => m.subtype),
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** P1, H2: a Stop that always blocks; in cc.cap_tool the model makes a tool call after LIMITS.capToolAt blocks. */
async function ccCap(ctx, name, toolAt) {
  const sc = scratchFor(ctx, 'cc', name);
  ctx.fake.handlers.set(sc.name, (v) => {
    if (toolAt !== null && v.pushes === toolAt && !v.results.length && v.lastUserText.includes(MARKS.push)) return use([['Read', { file_path: path.join(sc.wt, 'a.txt') }]]);
    return say(`PROBE-CAP-${v.pushes}`);
  });
  let blocks = 0;
  const s = await openClaude(ctx, sc, {
    prompt: prompt(sc.name, 'Say you are done.'),
    hooks: {
      Stop: {
        timeout: LIMITS.stopTimeoutS,
        fn: async () => {
          if (blocks >= LIMITS.capProbe) return {};
          blocks++;
          return { decision: 'block', reason: pushText(blocks, LIMITS.capProbe) };
        },
      },
    },
  });
  try {
    await s.untilResults(1);
    await sleep(LIMITS.quietMs);
  } finally {
    await s.close();
  }
  const main = mainOf(ctx, sc.name);
  const last = main.at(-1);
  const stops = s.hooks('Stop');
  return {
    facts: {
      tool_at: toolAt,
      stop_calls: stops.length,
      blocks_given: blocks,
      blocks_honoured: main.filter((r) => r.last_user_marks.includes(MARKS.push)).length,
      probe_allowed: stops.some((e) => clip(e.out) === '{}'),
      model_requests: main.length,
      tool_calls: s.msgs('assistant').flatMap((m) => m.tools).length,
      result: s.results()[0] ?? null,
      system_msgs: s.msgs('system').filter((m) => m.subtype !== 'init').map((m) => ({ subtype: m.subtype, raw: m.raw })),
      last_request_last_user: last?.last_user ?? null,
      stderr_tail: clip(s.stderr.slice(-600), 600),
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** Where a user message sent while a stop waited reached the model, against the push (P1). `sentAt` and `resultAt`
 *  bound it: a request before the turn's result is the same turn. */
export function userVerdict(requests, hookDoneAt, resultAt, pushMark, userMark) {
  const post = requests.filter((r) => r.at > hookDoneAt);
  const first = post[0] ?? null;
  const has = (r, m) => !!r?.markers?.[m];
  const withUser = post.find((r) => has(r, userMark)) ?? null;
  if (!withUser) return { verdict: 'dropped', first_push: has(first, pushMark), user_request: null };
  const sameRequest = has(first, pushMark) && has(first, userMark);
  const sameMessage = sameRequest && first.markers[pushMark].some((p) => first.markers[userMark].some((u) => u.message === p.message));
  const verdict = sameMessage ? 'merged' : sameRequest ? 'together' : withUser.at < resultAt ? 'after_push' : 'held';
  return { verdict, first_push: has(first, pushMark), user_request: withUser.n, user_sites: withUser.markers[userMark], push_sites: first?.markers?.[pushMark] ?? null };
}

/** P1: a user message sent while the Stop waits, then the push. */
async function ccUser(ctx) {
  const sc = scratchFor(ctx, 'cc', 'cc.user');
  const saw = (v) => ['push', 'user'].filter((k) => v.lastUserText.includes(k === 'push' ? MARKS.push : MARKS.user)).join('+') || 'none';
  ctx.fake.handlers.set(sc.name, (v) => (v.results.length ? say('PROBE-RESULT') : say(`PROBE-SAW ${saw(v)}`)));
  let n = 0;
  const s = await openClaude(ctx, sc, {
    prompt: prompt(sc.name, 'Say you are done.'),
    hooks: {
      Stop: {
        timeout: LIMITS.stopTimeoutS,
        fn: async (_i, { s: sess }) => {
          if (++n > 1) return {};
          sess.send(`${MARKS.user} Also look at sub/b.txt.`);
          await sleep(LIMITS.userDuringMs);
          return { decision: 'block', reason: pushText(1, 2) };
        },
      },
    },
  });
  try {
    await s.untilResults(1);
    await outcome(until(() => s.results().length >= 2, LIMITS.turnMs / 6, 'a second result'));
    await sleep(LIMITS.quietMs);
  } finally {
    await s.close();
  }
  const stop = s.hooks('Stop')[0];
  const main = mainOf(ctx, sc.name);
  return {
    facts: {
      ...userVerdict(main, stop?.done_at ?? 0, s.results()[0]?.at ?? Infinity, MARKS.push, MARKS.user),
      results: s.results().map((r) => ({ subtype: r.subtype, num_turns: r.num_turns })),
      stops: s.hooks('Stop').length,
      sequence: after(main, stop?.at ?? 0).map((r) => ({ n: r.n, last_user_marks: r.last_user_marks, reply: r.reply })),
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** The cache question of P1 for one held stop: the request after the push against the last one before it. */
export function cacheVerdict(main, holdStart, holdEnd) {
  const pre = main.filter((r) => r.at < holdStart).at(-1) ?? null;
  const post = main.find((r) => r.at > holdEnd) ?? null;
  if (!pre || !post) return { verdict: 'not seen', pre: pre?.n ?? null, post: post?.n ?? null };
  const reads = post.cache.read_hash !== null && (post.cache.read_hash === pre.cache.last_bp_hash || post.cache.read_tokens >= pre.cache.last_bp_tokens);
  return {
    verdict: reads ? 'reads the cache' : 'does not read the cache',
    hold_ms: holdEnd - holdStart,
    pre: { n: pre.n, breakpoints: pre.cache.breakpoints, last_bp_tokens: pre.cache.last_bp_tokens },
    post: { n: post.n, breakpoints: post.cache.breakpoints, read_tokens: post.cache.read_tokens, write_tokens: post.cache.write_tokens },
  };
}

/** P1: a stop held `holdMs`, then pushed; the request after it against the emulated cache. */
async function ccCache(ctx, name, holdMs, timeoutS) {
  const sc = scratchFor(ctx, 'cc', name);
  ctx.fake.handlers.set(sc.name, (v) => (v.lastUserText.includes(MARKS.push) ? say('PROBE-STOP-2 Fixed it.') : say(STOP_TEXT)));
  let n = 0;
  const s = await openClaude(ctx, sc, {
    prompt: prompt(sc.name, 'Say you are done.'),
    hooks: {
      Stop: {
        timeout: timeoutS,
        fn: async () => {
          if (++n > 1) return {};
          await sleep(holdMs);
          return { decision: 'block', reason: pushText(1, 2) };
        },
      },
    },
  });
  try {
    await s.untilResults(1, holdMs + LIMITS.turnMs);
  } finally {
    await s.close();
  }
  const stop = s.hooks('Stop')[0];
  const during = stop ? ctx.fake.requests.filter((r) => r.at > stop.at && r.at < stop.done_at && (r.scenario === sc.name || r.scenario === null)) : [];
  return {
    facts: { ...cacheVerdict(mainOf(ctx, sc.name), stop?.at ?? 0, stop?.done_at ?? 0), requests_during_hold: during.map((r) => ({ n: r.n, model: r.model, path: r.path })) },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** H3: an interrupted turn fires no Stop; an API error fires StopFailure, not Stop; a normal turn fires Stop. */
async function ccEnds(ctx) {
  const sc = scratchFor(ctx, 'cc', 'cc.ends');
  // A prompt whose turn got no answer (the interrupted one, the refused one) is sent again with the next one in the same
  // user message: the newest prompt, the message's last text block, decides.
  ctx.fake.handlers.set(sc.name, (v) => {
    if (v.lastText.includes(MARKS.apiError)) return { error: { status: 400, type: 'invalid_request_error', message: `${MARKS.apiError}: the probe refused this request` } };
    if (v.lastText.includes(MARKS.hold)) return say('PROBE-HELD', { delayMs: LIMITS.heldAnswerMs });
    return say('PROBE-NORMAL');
  });
  const s = await openClaude(ctx, sc, {
    prompt: prompt(sc.name, `${MARKS.hold} Answer.`),
    hooks: { Stop: { timeout: LIMITS.stopTimeoutS, fn: async () => ({}) }, StopFailure: { fn: async () => ({}) } },
  });
  const phases = {};
  try {
    await until(() => reqsOf(ctx, sc.name).some((r) => r.last_user_marks.includes(MARKS.hold)), LIMITS.startMs, 'the held request');
    await sleep(LIMITS.interruptAfterMs);
    phases.interrupt = await outcome(s.q.interrupt());
    await s.untilResults(1);
    phases.t1 = Date.now();
    s.send(prompt(sc.name, `${MARKS.apiError} Answer.`));
    await s.untilResults(2);
    phases.t2 = Date.now();
    s.send(prompt(sc.name, 'Answer normally.'));
    await s.untilResults(3);
    await sleep(LIMITS.quietMs);
  } finally {
    await s.close();
  }
  const count = (event, from, to) => s.hooks(event).filter((e) => e.at > from && e.at <= to).length;
  const [r1, r2, r3] = s.results();
  return {
    facts: {
      interrupt: { result: r1 ?? null, stop: count('Stop', 0, phases.t1), stop_failure: count('StopFailure', 0, phases.t1) },
      api_error: { result: r2 ?? null, stop: count('Stop', phases.t1, phases.t2), stop_failure: count('StopFailure', phases.t1, phases.t2), input: s.hooks('StopFailure')[0]?.input ?? null },
      normal: { result: r3 ?? null, stop: count('Stop', phases.t2, Infinity), stop_failure: count('StopFailure', phases.t2, Infinity) },
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** P4, H5: two calls in one response; PostToolBatch's additionalContext; whether the results were out first. */
async function ccBatch(ctx) {
  const sc = scratchFor(ctx, 'cc', 'cc.batch');
  ctx.fake.handlers.set(sc.name, (v) => {
    if (v.results.length) return say(v.lastUserText.includes(MARKS.batch) ? 'PROBE-BATCH-SEEN' : 'PROBE-BATCH-NOT-SEEN');
    return use([['Read', { file_path: path.join(sc.wt, 'a.txt') }], ['Read', { file_path: path.join(sc.wt, 'sub', 'b.txt') }]]);
  });
  const s = await openClaude(ctx, sc, {
    prompt: prompt(sc.name, 'Read both files.'),
    hooks: {
      PostToolBatch: { timeout: LIMITS.batchTimeoutS, fn: async () => ({ hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: `${MARKS.batch}: the probe's note after the batch.` } }) },
      Stop: { timeout: LIMITS.stopTimeoutS, fn: async () => ({}) },
    },
  });
  try {
    await s.untilResults(1);
  } finally {
    await s.close();
  }
  const batches = s.hooks('PostToolBatch');
  const next = batches[0] ? firstAfter(mainOf(ctx, sc.name), batches[0].at) : null;
  return {
    facts: {
      batch_calls: batches.length,
      tool_calls: batches[0]?.input.tool_calls ?? null,
      results_seen_at_hook: batches[0]?.results_seen ?? null,
      next_request: next ? { n: next.n, results: next.results, context_sites: next.markers[MARKS.batch] ?? null } : null,
      model_answer: next?.reply ?? null,
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** P2: two manual compactions (/compact with instructions, then without), the PreCompact outputs tried, PostCompact,
 *  SessionStart `compact` with additionalContext, and the request after each compaction. */
async function ccCompact(ctx) {
  const sc = scratchFor(ctx, 'cc', 'cc.compact');
  ctx.fake.handlers.set(sc.name, (v) => say(v.lastUserText.includes(MARKS.compacted) ? 'PROBE-COMPACTED-SEEN' : 'PROBE-TURN'));
  let pre = 0;
  const s = await openClaude(ctx, sc, {
    prompt: prompt(sc.name, 'First turn.'),
    hooks: {
      PreCompact: {
        fn: async () => (++pre === 1
          ? { systemMessage: `${MARKS.preSystem}: keep the probe's markers.` }
          : { hookSpecificOutput: { hookEventName: 'PreCompact', customInstructions: `${MARKS.preHso}: keep the probe's markers.`, additionalContext: `${MARKS.preContext}: keep them.` } }),
      },
      PostCompact: { fn: async () => ({}) },
      SessionStart: { matcher: 'compact', timeout: LIMITS.compactedTimeoutS, fn: async () => ({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `${MARKS.compacted}: the core's brief after a compaction.` } }) },
      Stop: { timeout: LIMITS.stopTimeoutS, fn: async () => ({}) },
    },
  });
  try {
    await s.untilResults(1);
    for (const [i, cmd] of [`/compact ${MARKS.instructions} keep the probe's markers`, '/compact'].entries()) {
      s.send(cmd);
      await until(() => s.msgs('system', 'compact_boundary').length > i || s.error !== null, LIMITS.turnMs, `compaction #${i + 1}`);
      await sleep(LIMITS.quietMs);
      const before = s.results().length;
      s.send(prompt(sc.name, `Turn after compaction ${i + 1}.`));
      await s.untilResults(before + 1);
    }
  } finally {
    await s.close();
  }
  const comps = reqsOf(ctx, sc.name).filter((r) => r.compaction);
  const afterEach = s.msgs('system', 'compact_boundary').map((b) => firstAfter(mainOf(ctx, sc.name), b.at));
  return {
    facts: {
      boundaries: s.msgs('system', 'compact_boundary').map((m) => m.meta),
      compaction_requests: comps.map((r) => ({ n: r.n, tools: r.tools, text: r.compaction_text, marks: Object.keys(r.markers) })),
      pre_compact: s.hooks('PreCompact').map((e) => ({ ...e.input, out: hookOut(e) })),
      post_compact: s.hooks('PostCompact').map((e) => e.input),
      session_start: s.hooks('SessionStart').map((e) => ({ source: e.input.source, out: hookOut(e) })),
      after: afterEach.map((r) => (r ? { n: r.n, compacted_sites: r.markers[MARKS.compacted] ?? null, summary_sites: r.markers[MARKS.recap] ?? null, reply: r.reply } : null)),
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** P2: whether a fake model's usage starts an automatic compaction, per environment (AUTOCOMPACT_RECIPES). */
async function ccAutocompact(ctx) {
  const out = [];
  for (const r of AUTOCOMPACT_RECIPES) {
    const sc = scratchFor(ctx, 'cc', `cc.autocompact.${r.id}`);
    ctx.fake.handlers.set(sc.name, () => say('PROBE-AUTO', { usage: { ...FAKE_USAGE, input_tokens: r.usage } }));
    const s = await openClaude(ctx, sc, { model: r.model, thirdParty: r.thirdParty, window: r.window, env: r.env, prompt: prompt(sc.name, 'First turn.'), hooks: { Stop: { timeout: LIMITS.stopTimeoutS, fn: async () => ({}) } } });
    try {
      await s.untilResults(1);
      s.send(prompt(sc.name, 'Second turn.'));
      await s.untilResults(2);
      await sleep(LIMITS.quietMs);
    } finally {
      await s.close();
    }
    out.push({
      recipe: r.id, model: r.model, env: { ...r.env, ...(r.thirdParty ? { CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(r.window) } : {}) }, usage: r.usage,
      compacted: s.msgs('system', 'compact_boundary').length > 0 || reqsOf(ctx, sc.name).some((x) => x.compaction),
      boundaries: s.msgs('system', 'compact_boundary').map((m) => m.meta),
      results: s.results().map((x) => ({ subtype: x.subtype, is_error: x.is_error, result: x.result })),
      error: s.error,
    });
  }
  return { facts: { recipes: out, any: out.some((x) => x.compacted) }, requests: ctx.fake.requests.filter((x) => x.scenario?.startsWith('cc.autocompact')) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Claude Code through its adapter over v2 (`--via adapter`)

/** Each step-6 request against the session's effective capabilities: what the adapter's `ready.caps` reports, and for a
 *  field it leaves out the entry's declaration (`declared`; runtime-spec §2.2: a field the report leaves out is not
 *  narrowed). Absent where they say none (a result), present and working where native, else it differs. */
export function v2CapsVerdict(caps, seen, declared = {}) {
  const one = (said, present, works) => {
    if (said === 'native') return present && works ? 'present' : 'differs (declared native)';
    return present ? 'differs (declared none, sent)' : 'absent (declared none)';
  };
  return {
    settle: one(caps?.settle?.kind ?? declared?.settle?.kind ?? 'none', seen.settle > 0, seen.settle_works),
    batch: one(caps?.batch_context ?? declared?.batch_context ?? 'none', seen.batch > 0, seen.batch_works),
    compacted: one(caps?.compaction_context ?? declared?.compaction_context ?? 'none', seen.compacted > 0, seen.compacted_works),
  };
}
/** Claude Code's declared capabilities, as its entry ships them. */
export const CC_DECLARED = JSON.parse(fs.readFileSync(path.join(ROOT, 'crates', 'ade-core', 'runtimes', 'claude-code.json'), 'utf8')).capabilities;
async function ccV2Turn(ctx) {
  const sc = scratchFor(ctx, 'ccv2', 'ccv2.turn');
  ctx.fake.handlers.set(sc.name, (v) => {
    if (v.lastUserText.includes(MARKS.second)) return say(v.lastUserText.includes(MARKS.compacted) ? 'PROBE-V2-COMPACTED-SEEN' : 'PROBE-V2-AFTER');
    if (v.lastUserText.includes(MARKS.push)) return say('PROBE-V2-PUSHED');
    if (v.results.length) return say(v.lastUserText.includes(MARKS.batch) ? 'PROBE-V2-BATCH-SEEN PROBE-STOP-1' : STOP_TEXT);
    return use([['Read', { file_path: path.join(sc.wt, 'a.txt') }], ['Read', { file_path: path.join(sc.wt, 'sub', 'b.txt') }]]);
  });
  let settles = 0;
  const answer = (m) => {
    if (m.kind === 'tool_call') return { verdict: 'allow' };
    if (m.kind === 'settle') return ++settles === 1 ? { continue: true, message: pushText(1, 2) } : { continue: false };
    if (m.kind === 'batch') return { context: `${MARKS.batch}: the probe's note after the batch.` };
    if (m.kind === 'compacted') return { context: `${MARKS.compacted}: the core's brief after a compaction.` };
    if (m.kind === 'app_tool') return { ok: true, text: 'PROBE-APP' };
    return { error: { code: 'request.unknown' } };
  };
  const init = v2Init(ctx, sc, { id: 'claude-code', exe: ctx.claude.exe, version: ctx.claude.version }, { settle: { timeout_s: LIMITS.stopTimeoutS } });
  const s = startV2(ADAPTERS.claude, init, answer);
  let ready = null;
  try {
    await s.until('ready', () => s.ins().some((m) => m.type === 'ready' || m.type === 'fatal'), LIMITS.startMs);
    ready = s.ins().find((m) => m.type === 'ready') ?? null;
    await s.until('turn_end #1', () => s.events('turn_end').length >= 1);
    const t1 = Date.now();
    s.userMessage('m-2', '/compact');
    await s.until('a compaction', () => reqsOf(ctx, sc.name).some((r) => r.compaction && r.at > t1));
    await outcome(s.until('turn_end #2', () => s.events('turn_end').length >= 2, LIMITS.turnMs / 6));
    await s.quiet();
    s.userMessage('m-3', prompt(sc.name, `${MARKS.second} After the compaction.`));
    await s.until('the turn after the compaction', () => s.events('turn_end').length >= 3 || (s.events('turn_end').length >= 2 && mainOf(ctx, sc.name).some((r) => r.last_user_marks.includes(MARKS.second))));
    await s.quiet();
  } finally {
    await s.stop();
  }
  const main = mainOf(ctx, sc.name);
  const settleReqs = s.requests('settle');
  const batchReqs = s.requests('batch');
  const compactedReqs = s.requests('compacted');
  const seen = {
    settle: settleReqs.length,
    settle_works: settleReqs.length >= 2 && settleReqs[0].continued === false && settleReqs[1].continued === true && withMark(main, MARKS.push).length > 0,
    batch: batchReqs.length,
    batch_works: batchReqs.some((b) => b.calls?.length === 2) && withMark(main, MARKS.batch).length > 0,
    compacted: compactedReqs.length,
    compacted_works: withMark(main, MARKS.compacted).length > 0,
  };
  return {
    facts: {
      caps: ready ? { settle: ready.caps?.settle ?? null, batch_context: ready.caps?.batch_context ?? null, compaction_context: ready.caps?.compaction_context ?? null } : null,
      verdict: v2CapsVerdict(ready?.caps, seen, CC_DECLARED),
      seen,
      compaction_events: s.events('compaction').map((e) => ({ phase: e.phase, reason: e.reason, tokens_before: e.tokens_before ?? null, tokens_after: e.tokens_after ?? null })),
      turn_ends: s.events('turn_end').map((e) => ({ reason: e.reason, model_turns: e.model_turns ?? null })),
      request_kinds: [...new Set(s.requests().map((r) => r.kind))],
      compaction_request_seen: reqsOf(ctx, sc.name).some((r) => r.compaction),
      misfits: s.misfits,
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// pi through its adapter over v2

function piRuntime(ctx) {
  return { id: 'pi', exe: ctx.pi.entry, version: ctx.pi.version, runner: process.execPath };
}
/** One pi session: started, its ready awaited; `answer(m, s)` answers the requests (tool calls allowed by default). */
async function openPi(ctx, sc, more, answer) {
  const s = startV2(ADAPTERS.pi, v2Init(ctx, sc, piRuntime(ctx), more), (m, x) => (m.kind === 'tool_call' ? { verdict: 'allow' } : answer(m, x)));
  await s.until('ready', () => s.ins().some((m) => m.type === 'ready' || m.type === 'fatal'), LIMITS.startMs);
  const fatal = s.ins().find((m) => m.type === 'fatal');
  if (fatal) throw new Error(`pi's adapter ended: ${clip(fatal, 300)}`);
  return s;
}
const settleView = (r) => ({ at: r.at, message_id: r.message_id ?? null, continued: r.continued, last_text: clip(r.last_text ?? '', 120), background: r.background, context_window: r.context_window ?? null, model: r.model ?? null, effort: r.effort ?? null, keys: Object.keys(r).filter((k) => !['type', 'id', 'kind', 'at'].includes(k)).sort() });

/** P1, P3, R:E8: a settle continued with the push, then allowed; a second message's settle. */
async function piSettle(ctx) {
  const sc = scratchFor(ctx, 'pi', 'pi.settle');
  ctx.fake.handlers.set(sc.name, (v) => {
    if (v.lastUserText.includes(MARKS.second)) return say('PROBE-SECOND-ANSWER');
    if (v.lastUserText.includes(MARKS.push)) return say('PROBE-STOP-2 Fixed it.');
    return say(STOP_TEXT);
  });
  let n = 0;
  const s = await openPi(ctx, sc, { settle: { timeout_s: LIMITS.stopTimeoutS } }, (m) => (m.kind === 'settle' ? (++n === 1 ? { continue: true, message: pushText(1, 2) } : { continue: false }) : { error: { code: 'request.unknown' } }));
  try {
    await s.until('turn_end #1', () => s.events('turn_end').length >= 1);
    s.userMessage('m-2', prompt(sc.name, `${MARKS.second} Say something short.`));
    await s.until('turn_end #2', () => s.events('turn_end').length >= 2);
  } finally {
    await s.stop();
  }
  const settles = s.requests('settle');
  const main = mainOf(ctx, sc.name);
  const ends = s.events('turn_end');
  const pushReq = settles[0] ? firstAfter(withMark(main, MARKS.push), settles[0].at) : null;
  return {
    facts: {
      settles: settles.map(settleView),
      push_form: pushReq?.markers[MARKS.push][0] ?? null,
      turn1: { turn_ends: ends.filter((e) => e.at < (s.log.find((l) => l.out?.id === 'm-2')?.at ?? Infinity)).length, model_turns: ends[0]?.model_turns ?? null, model_requests: main.filter((r) => r.at < ends[0]?.at).length },
      turn_ends: ends.map((e) => ({ reason: e.reason, model_turns: e.model_turns ?? null })),
      ready_caps: s.ins().find((m) => m.type === 'ready')?.caps ?? null,
      misfits: s.misfits,
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** P1: a settle left unanswered past its timeout_s: does pi wait for the core? */
async function piWait(ctx) {
  const sc = scratchFor(ctx, 'pi', 'pi.wait');
  ctx.fake.handlers.set(sc.name, () => say(STOP_TEXT));
  const s = await openPi(ctx, sc, { settle: { timeout_s: LIMITS.shortTimeoutS } }, (m) => (m.kind === 'settle' ? undefined : { error: { code: 'request.unknown' } }));
  let held = null;
  let endBefore = null;
  try {
    await s.until('a settle', () => s.requests('settle').length >= 1);
    held = s.requests('settle')[0];
    await sleep(LIMITS.unansweredMs);
    endBefore = s.events('turn_end').length;
    s.reply(held.id, { continue: false });
    await s.until('turn_end', () => s.events('turn_end').length >= 1);
  } finally {
    await s.stop();
  }
  const end = s.events('turn_end')[0];
  return {
    facts: {
      timeout_s: LIMITS.shortTimeoutS, unanswered_ms: LIMITS.unansweredMs, turn_ends_while_unanswered: endBefore,
      cancelled: s.ins().some((m) => m.type === 'cancel'), turn_end_after_reply_ms: end ? end.at - (held.at + LIMITS.unansweredMs) : null,
      turn_end: end ? { reason: end.reason, model_turns: end.model_turns } : null,
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** P1: a settle the core answers with an error (a failed settle): does the stop happen? */
async function piRefused(ctx) {
  const sc = scratchFor(ctx, 'pi', 'pi.refused');
  ctx.fake.handlers.set(sc.name, () => say(STOP_TEXT));
  const s = await openPi(ctx, sc, { settle: { timeout_s: LIMITS.stopTimeoutS } }, () => ({ error: { code: 'request.unknown' } }));
  try {
    await s.until('turn_end', () => s.events('turn_end').length >= 1);
    await s.quiet();
  } finally {
    await s.stop();
  }
  const settle = s.requests('settle')[0];
  return {
    facts: {
      settles: s.requests('settle').length, turn_end: s.events('turn_end').map((e) => ({ reason: e.reason, model_turns: e.model_turns })),
      requests_after_settle: settle ? after(mainOf(ctx, sc.name), settle.at).length : null, errors: s.events('error').map((e) => clip(e, 200)),
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** P1, P3: LIMITS.piContinues continues in a row (more than Claude Code's cap), on a task without an effort. */
async function piMany(ctx) {
  const sc = scratchFor(ctx, 'pi', 'pi.many');
  ctx.fake.handlers.set(sc.name, (v) => say(`PROBE-MANY-${v.pushes}`));
  let n = 0;
  const cap = LIMITS.piContinues + 1;
  const s = await openPi(ctx, sc, { settle: { timeout_s: LIMITS.stopTimeoutS }, controls: { ...CONTROLS, effort: null } }, (m) => {
    if (m.kind !== 'settle') return { error: { code: 'request.unknown' } };
    return ++n <= LIMITS.piContinues ? { continue: true, message: pushText(n, cap) } : { continue: false };
  });
  try {
    await s.until('turn_end', () => s.events('turn_end').length >= 1);
  } finally {
    await s.stop();
  }
  const settles = s.requests('settle');
  return {
    facts: {
      continues: LIMITS.piContinues, settles: settles.length, continued: settles.map((r) => r.continued), model_requests: mainOf(ctx, sc.name).length,
      turn_ends: s.events('turn_end').map((e) => ({ reason: e.reason, model_turns: e.model_turns })), effort_in_settle: settles.map((r) => r.effort ?? null), model_in_settle: settles[0]?.model ?? null,
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** P1: a user message while the first settle waits (then a continue), another while the second waits (then an allow). */
async function piUser(ctx) {
  const sc = scratchFor(ctx, 'pi', 'pi.user');
  const saw = (v) => [['push', MARKS.push], ['user', MARKS.user], ['late', MARKS.userLate]].filter(([, m]) => v.lastUserText.includes(m)).map(([k]) => k).join('+') || 'none';
  ctx.fake.handlers.set(sc.name, (v) => say(`PROBE-SAW ${saw(v)}`));
  let n = 0;
  const s = await openPi(ctx, sc, { settle: { timeout_s: LIMITS.stopTimeoutS } }, (m, x) => {
    if (m.kind !== 'settle') return { error: { code: 'request.unknown' } };
    n++;
    if (n === 1) {
      x.userMessage('m-2', `${MARKS.user} Also look at sub/b.txt.`);
      setTimeout(() => x.reply(m.id, { continue: true, message: pushText(1, 2) }), LIMITS.userDuringMs);
      return undefined;
    }
    if (n === 2) {
      x.userMessage('m-3', `${MARKS.userLate} And at a.txt.`);
      setTimeout(() => x.reply(m.id, { continue: false }), LIMITS.userDuringMs);
      return undefined;
    }
    return { continue: false };
  });
  try {
    await s.until('turn_end #1', () => s.events('turn_end').length >= 1);
    await s.quiet(LIMITS.quietMs * 2);
  } finally {
    await s.stop();
  }
  const sent = (id) => s.log.find((l) => l.out?.id === id)?.at ?? null;
  const main = mainOf(ctx, sc.name);
  const settles = s.requests('settle');
  const ends = s.events('turn_end');
  const where = (mark, id) => {
    const req = withMark(main, mark)[0] ?? null;
    const at = sent(id);
    const named = settles.find((x) => x.at > at && x.message_id === id) ?? null;
    return {
      sent_at: at, reached_model: req ? req.n : null, before_first_turn_end: req ? req.at < (ends[0]?.at ?? Infinity) : null,
      first_settle_after: settles.find((x) => x.at > at)?.message_id ?? null, settle_names_it_before_model_saw_it: !!named && (!req || named.at < req.at),
    };
  };
  return {
    facts: {
      m2: where(MARKS.user, 'm-2'), m3: where(MARKS.userLate, 'm-3'),
      settles: settles.map(settleView), turn_ends: ends.map((e) => ({ at: e.at, reason: e.reason, model_turns: e.model_turns })),
      sequence: main.map((r) => ({ n: r.n, at: r.at, last_user_marks: r.last_user_marks, reply: r.reply })),
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** P1: the first settle held `holdMs`, then continued; the request after it against the emulated cache. */
async function piCache(ctx, name, holdMs) {
  const sc = scratchFor(ctx, 'pi', name);
  ctx.fake.handlers.set(sc.name, (v) => (v.lastUserText.includes(MARKS.push) ? say('PROBE-STOP-2 Fixed it.') : say(STOP_TEXT)));
  let n = 0;
  let held = null;
  const s = await openPi(ctx, sc, { settle: { timeout_s: LIMITS.stopTimeoutS } }, (m, x) => {
    if (m.kind !== 'settle') return { error: { code: 'request.unknown' } };
    if (++n > 1) return { continue: false };
    held = { at: Date.now() };
    setTimeout(() => {
      held.done_at = Date.now();
      x.reply(m.id, { continue: true, message: pushText(1, 2) });
    }, holdMs);
    return undefined;
  });
  try {
    await s.until('turn_end', () => s.events('turn_end').length >= 1, holdMs + LIMITS.turnMs);
  } finally {
    await s.stop();
  }
  const during = held ? ctx.fake.requests.filter((r) => r.at > held.at && r.at < held.done_at && r.scenario === sc.name) : [];
  return {
    facts: { ...cacheVerdict(mainOf(ctx, sc.name), held?.at ?? 0, held?.done_at ?? 0), requests_during_hold: during.map((r) => ({ n: r.n, model: r.model })) },
    session: s.record(),
    requests: reqsOf(ctx, sc.name),
  };
}

/** A pi session two long answers deep (pi keeps LIMITS.bigTextChars / 4 recent tokens: there is something to compact),
 *  whose next answer reports usage past pi's threshold when the prompt asks for it. */
async function piLongSession(ctx, name) {
  const sc = scratchFor(ctx, 'pi', name);
  const filler = (k) => `${MARKS.scenario}${sc.name} ${MARKS.big}-${k} ${'probe filler text for the compaction. '.repeat(Math.ceil(LIMITS.bigTextChars / 40))}`.slice(0, LIMITS.bigTextChars);
  ctx.fake.handlers.set(sc.name, (v) => {
    if (v.lastUserText.includes(MARKS.threshold)) return say('PROBE-THRESHOLD-ANSWER', { usage: { ...FAKE_USAGE, input_tokens: LIMITS.bigUsageTokens } });
    if (v.lastUserText.includes(MARKS.big)) return say(filler(v.lastUserText.includes(`${MARKS.big} two`) ? 2 : 1));
    return say('PROBE-TURN');
  });
  const s = await openPi(ctx, sc, { prompt: { id: 'm-1', text: prompt(sc.name, `${MARKS.big} one: write a long answer.`) } }, () => ({ error: { code: 'request.unknown' } }));
  await s.until('turn_end #1', () => s.events('turn_end').length >= 1);
  s.userMessage('m-2', prompt(sc.name, `${MARKS.big} two: write another long answer.`));
  await s.until('turn_end #2', () => s.events('turn_end').length >= 2);
  return { sc, s };
}
const compactionEvents = (s, from, to = Infinity) => s.events('compaction').filter((e) => e.at > from && e.at <= to)
  .map((e) => ({ phase: e.phase, reason: e.reason, tokens_before: e.tokens_before ?? null, tokens_after: e.tokens_after ?? null }));

/** P2: pi's compact command on a session large enough. */
async function piCompact(ctx) {
  const { sc, s } = await piLongSession(ctx, 'pi.compact');
  let reply = null;
  let t0 = 0;
  try {
    t0 = Date.now();
    const id = s.command('compact');
    await s.until('the compact reply', () => s.replyTo(id) !== null);
    reply = s.replyTo(id);
    await s.quiet();
  } finally {
    await s.stop();
  }
  return {
    facts: {
      reply: reply ? { ok: reply.ok, error: reply.error ?? null } : null, events: compactionEvents(s, t0),
      compaction_requests: reqsOf(ctx, sc.name).filter((r) => r.compaction).map((r) => ({ n: r.n, text: r.compaction_text })),
      errors: s.events('error').map((e) => clip(e, 200)),
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name).map((r) => ({ ...r, markers: Object.keys(r.markers) })),
  };
}

/** P2: a turn whose reported usage crosses pi's threshold (its window less its reserve): a compaction after the turn,
 *  or before the next run (pi checks at both). */
async function piCompactAuto(ctx) {
  const { sc, s } = await piLongSession(ctx, 'pi.compact_auto');
  const marks = {};
  try {
    marks.threshold = Date.now();
    s.userMessage('m-3', prompt(sc.name, `${MARKS.threshold}: answer briefly.`));
    await s.until('turn_end #3', () => s.events('turn_end').length >= 3);
    await outcome(s.until('a compaction', () => s.events('compaction').some((e) => e.at > marks.threshold && e.phase === 'end'), LIMITS.autoCompactWaitMs));
    marks.next = Date.now();
    s.userMessage('m-4', prompt(sc.name, 'One more short answer.'));
    await s.until('turn_end #4', () => s.events('turn_end').length >= 4);
    await s.quiet();
  } finally {
    await s.stop();
  }
  return {
    facts: {
      usage: LIMITS.bigUsageTokens, after_the_turn: compactionEvents(s, marks.threshold ?? Infinity, marks.next ?? Infinity), before_the_next_run: compactionEvents(s, marks.next ?? Infinity),
      context_after_the_turn: s.events('context').filter((e) => e.at > (marks.threshold ?? Infinity) && e.at < (marks.next ?? Infinity)).map((e) => ({ used: e.used, size: e.size })),
      errors: s.events('error').map((e) => clip(e, 200)),
    },
    session: s.record(),
    requests: reqsOf(ctx, sc.name).map((r) => ({ ...r, markers: Object.keys(r.markers) })),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// P5: test runners and §2.1's runner patterns

export function runnerTable() {
  if (fs.existsSync(RULES_FILE)) return { source: path.relative(ROOT, RULES_FILE), runners: readJson(RULES_FILE).runners };
  return { source: 'docs/anti-laziness-spec.md §2.1', runners: RUNNERS_SPEC };
}
/** A runner's counts from a check's output, as §2.1 says: each pattern on every line, the first capture of each match
 *  summed; a count no line matched is null. */
export function runnerCounts(runner, output) {
  const out = {};
  for (const k of ['passed', 'failed', 'skipped']) {
    const re = new RegExp(runner[k], 'g');
    let sum = null;
    for (const line of String(output).split(/\r?\n/)) {
      for (const m of line.matchAll(re)) sum = (sum ?? 0) + Number(m[1]);
    }
    out[k] = sum;
  }
  return out;
}
const matchesCounts = (c) => c.passed === SAMPLE_COUNTS.passed && c.failed === SAMPLE_COUNTS.failed && c.skipped === SAMPLE_COUNTS.skipped;
function runOne(cmd, args, opts) {
  const t0 = performance.now();
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: LIMITS.turnMs, maxBuffer: 64 * 1024 * 1024, ...opts });
  return { code: r.status, ms: Math.round(performance.now() - t0), output: `${r.stdout ?? ''}${r.stderr ?? ''}`, error: r.error ? String(r.error.message) : null };
}
function runnerFact(table, id, command, run) {
  const runner = table.runners.find((r) => r.id === id);
  const counts = runnerCounts(runner, run.output);
  const lines = run.output.split(/\r?\n/).filter((l) => l.trim());
  const summary = lines.filter((l) => SUMMARY_LINE.test(l)).slice(-12);
  return { command, command_matches: new RegExp(runner.command).test(command), exit: run.code, ms: run.ms, counts, reads_the_counts: matchesCounts(counts), summary, tail: lines.slice(-6) };
}
async function p5Node(ctx) {
  const dir = fresh(path.join(ctx.out, 'p5', 'node'));
  fs.writeFileSync(path.join(dir, 'sample.test.mjs'), [
    "import test from 'node:test';", "import assert from 'node:assert';",
    "test('passes one', () => {});", "test('passes two', () => {});",
    "test('fails', () => { assert.strictEqual(1, 2); });", "test.skip('is skipped', () => {});", '',
  ].join('\n'));
  const table = runnerTable();
  const plain = runOne(process.execPath, ['--test', 'sample.test.mjs'], { cwd: dir });
  const tap = runOne(process.execPath, ['--test', '--test-reporter=tap', 'sample.test.mjs'], { cwd: dir });
  return {
    facts: {
      table: table.source, node: process.version,
      default_reporter: runnerFact(table, 'node_test', 'node --test sample.test.mjs', plain),
      tap_reporter: runnerFact(table, 'node_test', 'node --test --test-reporter=tap sample.test.mjs', tap),
    },
  };
}
async function p5Cargo(ctx) {
  const dir = fresh(path.join(ctx.out, 'p5', 'cargo'));
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'Cargo.toml'), '[package]\nname = "probe_runner"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n');
  fs.writeFileSync(path.join(dir, 'src', 'lib.rs'), [
    '#[cfg(test)]', 'mod tests {', '    #[test]', '    fn passes_one() {}', '    #[test]', '    fn passes_two() {}',
    '    #[test]', '    fn fails() {', '        assert_eq!(1, 2);', '    }', '    #[test]', '    #[ignore]', '    fn is_ignored() {}', '}', '',
  ].join('\n'));
  const table = runnerTable();
  const run = runOne('cargo', ['test', '--offline', '-j', '1'], { cwd: dir, env: { ...process.env, CARGO_TARGET_DIR: path.join(dir, 'target') } });
  fs.rmSync(path.join(dir, 'target'), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return { facts: { table: table.source, cargo: runOne('cargo', ['--version'], {}).output.trim(), run: runnerFact(table, 'cargo', 'cargo test --offline -j 1', run) } };
}
async function p5Others(ctx) {
  const found = {};
  for (const [id, names] of Object.entries(OTHER_RUNNERS)) {
    const local = names.flatMap((n) => [n, `${n}.cmd`]).map((n) => path.join(ROOT, 'node_modules', '.bin', n)).filter((p) => fs.existsSync(p));
    const onPath = names.filter((n) => spawnSync('where', [n], { windowsHide: true }).status === 0);
    found[id] = { local, on_path: onPath };
  }
  const py = runOne('py', ['-3', '-m', 'pytest', '--version'], {});
  found.pytest.python_module = { exit: py.code, output: clip(py.output.trim(), 200) };
  return { facts: { found, installed: Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v.local.length > 0 || v.on_path.length > 0 || (k === 'pytest' && v.python_module.exit === 0)])) } };
}

// ---------------------------------------------------------------------------------------------------------------------
// P6: snapshots and tree ids (§4.2), timed on this machine

function gitEnv(extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_')) env[k] = v;
  return Object.assign(env, { GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }, extra);
}
function git(args, cwd, extra = {}) {
  const t0 = performance.now();
  const r = spawnSync('git', [...GIT_CONFIG.flatMap((c) => ['-c', c]), ...args], { cwd, env: gitEnv(extra), windowsHide: true, maxBuffer: 256 * 1024 * 1024, timeout: LIMITS.scenarioMs });
  const ms = Math.round(performance.now() - t0);
  if (r.status !== 0) throw new Error(`git ${args.slice(0, 3).join(' ')} failed (${r.status}): ${clip(String(r.stderr ?? ''), 400)}`);
  return { out: r.stdout, ms };
}
/** The untracked files too large for a snapshot, as `:(exclude)` pathspecs (§4.2 step 2). */
export function excludesFor(files, sizeOf, max = SNAPSHOT.max_file_bytes) {
  const big = files.filter((f) => sizeOf(f) > max);
  return { big, pathspecs: big.map((f) => `:(exclude,literal)${f}`) };
}
const nulList = (buf) => buf.toString('utf8').split('\0').filter(Boolean);
/** One tree id, as §4.2 makes it: in a repository, a private index (a copy of the repository's at first use, its
 *  assume-unchanged and skip-worktree bits cleared) with the task's own object store and the repository's objects as
 *  alternates; in a folder without git, a shadow repository in the data folder. Each step timed. */
export function treeId(o) {
  const t0 = performance.now();
  const steps = {};
  const env = o.shadow ? { GIT_DIR: o.shadow, GIT_WORK_TREE: o.folder, GIT_INDEX_FILE: o.index } : { GIT_INDEX_FILE: o.index, GIT_OBJECT_DIRECTORY: o.objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(o.folder, '.git', 'objects') };
  if (!o.shadow && !fs.existsSync(o.index)) {
    const c0 = performance.now();
    fs.mkdirSync(o.objects, { recursive: true });
    fs.copyFileSync(path.join(o.folder, '.git', 'index'), o.index);
    steps.copy_index = Math.round(performance.now() - c0);
  }
  if (!o.shadow) {
    const v = git(['ls-files', '-v', '-z'], o.folder, env);
    const flagged = nulList(v.out).filter((l) => /^[a-zS]/.test(l)).map((l) => l.slice(2));
    steps.bits = v.ms;
    if (flagged.length) steps.clear_bits = git(['update-index', '--no-assume-unchanged', '--no-skip-worktree', '--', ...flagged], o.folder, env).ms;
  }
  const u = git(['ls-files', '--others', '--exclude-standard', '-z'], o.folder, env);
  const untracked = nulList(u.out);
  // A shared folder changes while it is read (another writer, §4.2): a file gone since the listing has no size.
  const sizes = new Map(untracked.map((f) => [f, fs.statSync(path.join(o.folder, f), { throwIfNoEntry: false })?.size ?? 0]));
  const ex = excludesFor(untracked, (f) => sizes.get(f));
  steps.untracked = u.ms;
  steps.add = git(['add', '-A', '--', '.', ...ex.pathspecs], o.folder, env).ms;
  const w = git(['write-tree'], o.folder, env);
  steps.write_tree = w.ms;
  const bytes = untracked.filter((f) => !ex.big.includes(f)).reduce((n, f) => n + sizes.get(f), 0);
  return { id: w.out.toString().trim(), ms: Math.round(performance.now() - t0), steps, untracked: untracked.length, untracked_bytes: bytes, excluded: ex.big };
}
function listing(dir) {
  const out = [];
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(p, r);
      else out.push(`${r} ${fs.statSync(p).size}`);
    }
  };
  walk(dir, '');
  return out.sort();
}
function repoState(repo) {
  const g = path.join(repo, '.git');
  return sha256([sha256(fs.readFileSync(path.join(g, 'index'))), fs.readFileSync(path.join(g, 'HEAD'), 'utf8'), ...listing(path.join(g, 'refs')), ...listing(path.join(g, 'objects'))].join('\n'));
}
function corpusOf(args) {
  if (args.corpus) return args.corpus;
  const src = path.join(process.env.CARGO_HOME ?? path.join(os.homedir(), '.cargo'), 'registry', 'src');
  const index = fs.existsSync(src) ? fs.readdirSync(src).sort()[0] : null;
  return index ? path.join(src, index) : null;
}
async function p6Repo(ctx) {
  const corpus = corpusOf(ctx.args);
  if (!corpus || !fs.existsSync(corpus)) return { not_run: 'no corpus (--corpus, or a cargo registry)' };
  const base = fresh(path.join(ctx.out, 'p6', 'repo'));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  let files = 0;
  const crates = [];
  for (const c of fs.readdirSync(corpus).sort()) {
    if (files >= P6.repoMinFiles) break;
    fs.cpSync(path.join(corpus, c), path.join(repo, c), { recursive: true });
    crates.push(c);
    files += listing(path.join(repo, c)).length;
  }
  const id = ['-c', 'user.name=probe', '-c', 'user.email=probe@localhost'];
  const setup0 = performance.now();
  git(['init', '-q'], repo);
  git(['add', '-A'], repo);
  git([...id, 'commit', '-q', '-m', 'base'], repo);
  const setupMs = Math.round(performance.now() - setup0);
  const tracked = nulList(git(['ls-files', '-z'], repo).out);
  const bytes = tracked.reduce((n, f) => n + fs.statSync(path.join(repo, f)).size, 0);
  const before = repoState(repo);
  const snap = { folder: repo, index: path.join(base, 'snap', 'index'), objects: path.join(base, 'snap', 'objects') };
  fs.mkdirSync(path.dirname(snap.index), { recursive: true });
  const first = treeId(snap);
  const second = treeId(snap);
  const rs = tracked.filter((f) => f.endsWith('.rs'));
  for (const f of rs.slice(0, P6.edits)) fs.appendFileSync(path.join(repo, f), '\n// probe edit\n');
  const moved = rs[P6.edits];
  fs.renameSync(path.join(repo, moved), path.join(repo, `${moved}.moved.rs`));
  fs.writeFileSync(path.join(repo, 'probe_new.rs'), 'fn probe() {}\n');
  const third = treeId(snap);
  const env = { GIT_INDEX_FILE: snap.index, GIT_OBJECT_DIRECTORY: snap.objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(repo, '.git', 'objects') };
  const diff = git(['diff', '-U3', '-M', '--no-ext-diff', '--no-textconv', first.id, third.id], repo, env);
  const status = git(['diff', '--name-status', '-M', '--no-ext-diff', first.id, third.id], repo, env).out.toString().trim().split(/\r?\n/);
  const after_ = repoState(repo);
  const result = {
    facts: {
      corpus, crates: crates.length, files: tracked.length, bytes, setup_ms: setupMs,
      first: { ms: first.ms, steps: first.steps }, second: { ms: second.ms, steps: second.steps, same_id: second.id === first.id },
      after_edits: { ms: third.ms, steps: third.steps, changed: third.id !== second.id, edits: P6.edits, renamed: 1, added: 1 },
      diff: { ms: diff.ms, bytes: diff.out.length, name_status: status },
      repo_untouched: before === after_, snapshot_objects: listing(snap.objects).length,
    },
  };
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return result;
}
async function p6Shadow(ctx) {
  const base = fresh(path.join(ctx.out, 'p6', 'shadow'));
  const shadow = path.join(base, 'shadow');
  git(['init', '--bare', '-q', shadow], base);
  fs.mkdirSync(path.join(shadow, 'info'), { recursive: true });
  fs.writeFileSync(path.join(shadow, 'info', 'exclude'), `${SNAPSHOT.shadow_exclude.join('\n')}\n`);
  const snap = { folder: ROOT, shadow, index: path.join(base, 'index') };
  const hadGit = fs.existsSync(path.join(ROOT, '.git'));
  const first = treeId(snap);
  const counted = first.untracked;
  const second = treeId(snap);
  const env = { GIT_DIR: shadow, GIT_WORK_TREE: ROOT, GIT_INDEX_FILE: snap.index };
  const diff = git(['diff', '-U3', '-M', '--no-ext-diff', '--no-textconv', '--stat', first.id, second.id], ROOT, env);
  const result = {
    facts: {
      folder: ROOT, files: counted, bytes: first.untracked_bytes, over_limit: counted > SNAPSHOT.shadow_max_files, excluded_by_size: first.excluded,
      first: { ms: first.ms, steps: first.steps }, second: { ms: second.ms, steps: second.steps, same_id: second.id === first.id },
      diff: { ms: diff.ms, stat: clip(diff.out.toString().trim(), 400) },
      nothing_written: !hadGit && !fs.existsSync(path.join(ROOT, '.git')), shadow_objects: listing(path.join(shadow, 'objects')).length,
    },
  };
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// H12: the SDK's typings still name Claude Code's own verifiers

async function h12Typings(ctx) {
  const dts = fs.readFileSync(path.join(ctx.sdk.root, '@anthropic-ai', 'claude-agent-sdk', 'sdk.d.ts'), 'utf8');
  const names = { prompt_hook: "type: 'prompt'", agent_hook: "type: 'agent'", async_rewake: 'asyncRewake' };
  return { facts: Object.fromEntries(Object.entries(names).map(([k, v]) => [k, dts.includes(v)])) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Facts E1 to E6 and the canaries

const f = (rep, name) => rep.scenarios[name]?.facts ?? null;
/** The canaries of §6.5 from the scenarios' facts: true (holds), false (differs), null (not run, or a fact that only
 *  says what can happen and was not seen). */
export function canaries(rep) {
  const settle = f(rep, 'cc.settle');
  const cap = f(rep, 'cc.cap');
  const capTool = f(rep, 'cc.cap_tool');
  const ends = f(rep, 'cc.ends');
  const thr = f(rep, 'cc.throw');
  const tmo = f(rep, 'cc.timeout');
  const batch = f(rep, 'cc.batch');
  const pis = f(rep, 'pi.settle');
  const typ = f(rep, 'h12.typings');
  const s1 = settle?.stops?.[0];
  const has = (k) => s1?.keys?.includes(k);
  const out = {
    H1: settle ? has('stop_hook_active') && has('last_assistant_message') && has('background_tasks') && has('session_crons') && settle.push_continued
      && (s1.background_tasks ?? []).some((t) => t.status) : null,
    H2: cap && capTool ? cap.blocks_honoured === CLAUDE_CAP && !cap.probe_allowed && capTool.blocks_honoured > CLAUDE_CAP : null,
    H3: ends ? ends.interrupt.stop === 0 && ends.api_error.stop === 0 && ends.api_error.stop_failure >= 1 && ends.normal.stop >= 1 : null,
    H4: thr && tmo ? !!thr.result && thr.requests_after_hook === 0 && !!tmo.result && !tmo.late_block_reached_model : null,
    H5: batch ? batch.batch_calls === 1 && (batch.tool_calls ?? []).length === 2 && !!batch.next_request?.context_sites : null,
    H10: settle ? (settle.stops ?? []).every((x) => typeof x.prompt_id === 'string' && x.context_window !== null) && settle.prompt_ids[0] === settle.prompt_ids[1]
      && settle.prompt_ids.at(-1) !== settle.prompt_ids[0] : null,
    H11: settle ? s1?.last_assistant_message === STOP_TEXT : null,
    H12: typ ? typ.prompt_hook && typ.agent_hook && typ.async_rewake : null,
    H13: settle ? ((settle.stops ?? []).some((x) => x.final_seen === false) ? true : null) : null,
    'R:E8': pis ? pis.push_form?.role === 'user' && pis.push_form?.block === 'text' && pis.settles.length >= 2 && pis.settles[1].continued === true : null,
  };
  return out;
}
/** The open facts E1 to E6, each from the scenarios that answer it. */
export function factsOf(rep) {
  const g = (name) => f(rep, name);
  return {
    E1: {
      continue_form: { claude_code: g('cc.settle')?.push_form ?? null, claude_code_third_party: g('cc.settle_3p')?.push_form ?? null, pi: g('pi.settle')?.push_form ?? null,
        claude_code_additional_context: g('cc.settle')?.context_form ?? null },
      turn_end: { claude_code: g('cc.settle')?.turn1 ?? null, pi: g('pi.settle')?.turn1 ?? null },
      unanswered: { claude_code: g('cc.timeout') ? { signal_aborted_after_ms: g('cc.timeout').signal_aborted_after_ms, result_after_ms: g('cc.timeout').result_after_ms, late_block_reached_model: g('cc.timeout').late_block_reached_model } : null,
        pi: g('pi.wait') ?? null },
      failed: { claude_code: g('cc.throw') ? { result: g('cc.throw').result?.subtype ?? null, requests_after_hook: g('cc.throw').requests_after_hook } : null,
        pi_error_reply: g('pi.refused') ? { turn_end: g('pi.refused').turn_end, requests_after_settle: g('pi.refused').requests_after_settle } : null },
      cap: { claude_code: g('cc.cap') ? { stop_calls: g('cc.cap').stop_calls, blocks: g('cc.cap').blocks_given, honoured: g('cc.cap').blocks_honoured, result: g('cc.cap').result, system_msgs: g('cc.cap').system_msgs } : null,
        claude_code_tool_resets: g('cc.cap_tool') ? { blocks: g('cc.cap_tool').blocks_given, honoured: g('cc.cap_tool').blocks_honoured, tool_calls: g('cc.cap_tool').tool_calls } : null,
        pi: g('pi.many') ? { continues: g('pi.many').continues, settles: g('pi.many').settles, turn_ends: g('pi.many').turn_ends } : null },
      user_during: { claude_code: g('cc.user') ? { verdict: g('cc.user').verdict, results: g('cc.user').results } : null, pi: g('pi.user') ? { m2: g('pi.user').m2, m3: g('pi.user').m3, turn_ends: g('pi.user').turn_ends.length } : null },
      cache: { claude_code_10s: g('cc.cache')?.verdict ?? null, pi_10s: g('pi.cache')?.verdict ?? null, claude_code_6min: rep.scenarios['long.cache']?.facts?.claude_code?.verdict ?? null,
        pi_6min: rep.scenarios['long.cache']?.facts?.pi?.verdict ?? null },
    },
    E2: { claude_code: g('cc.compact') ?? null, claude_code_auto: g('cc.autocompact') ?? null, pi: g('pi.compact') ?? null, pi_auto: g('pi.compact_auto') ?? null },
    E3: {
      claude_code_first_party: g('cc.settle')?.stops?.[0] ? { model: g('cc.settle').stops[0].model, effort: g('cc.settle').stops[0].effort, context_window: g('cc.settle').stops[0].context_window } : null,
      claude_code_third_party: g('cc.settle_3p')?.stops?.[0] ? { model: g('cc.settle_3p').stops[0].model, effort: g('cc.settle_3p').stops[0].effort, context_window: g('cc.settle_3p').stops[0].context_window } : null,
      pi_with_effort: g('pi.settle')?.settles?.[0] ?? null, pi_without_effort: g('pi.many') ? { effort: g('pi.many').effort_in_settle[0], model: g('pi.many').model_in_settle } : null,
    },
    E4: g('cc.batch') ?? null,
    E5: { node: g('p5.node') ?? null, cargo: g('p5.cargo') ?? null, others: g('p5.others') ?? null },
    E6: { repo: rep.scenarios['p6.repo']?.facts ?? rep.scenarios['p6.repo'] ?? null, shadow: g('p6.shadow') ?? null },
    via_adapter: g('ccv2.turn') ?? null,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Running

const SCENARIOS = [
  ['h12.typings', h12Typings, 'sdk'],
  ['p5.node', p5Node],
  ['p5.others', p5Others],
  ['p5.cargo', p5Cargo, 'cargo'],
  ['cc.settle', ccSettle, 'claude'],
  ['cc.settle_3p', ccSettle3p, 'claude'],
  ['cc.timeout', ccTimeout, 'claude'],
  ['cc.throw', ccThrow, 'claude'],
  ['cc.cap', (ctx) => ccCap(ctx, 'cc.cap', null), 'claude'],
  ['cc.cap_tool', (ctx) => ccCap(ctx, 'cc.cap_tool', LIMITS.capToolAt), 'claude'],
  ['cc.user', ccUser, 'claude'],
  ['cc.cache', (ctx) => ccCache(ctx, 'cc.cache', LIMITS.gateHoldMs, LIMITS.stopTimeoutS), 'claude'],
  ['cc.ends', ccEnds, 'claude'],
  ['cc.batch', ccBatch, 'claude'],
  ['cc.compact', ccCompact, 'claude'],
  ['cc.autocompact', ccAutocompact, 'claude'],
  ['ccv2.turn', ccV2Turn, 'adapter'],
  ['pi.settle', piSettle, 'pi'],
  ['pi.wait', piWait, 'pi'],
  ['pi.refused', piRefused, 'pi'],
  ['pi.many', piMany, 'pi'],
  ['pi.user', piUser, 'pi'],
  ['pi.cache', (ctx) => piCache(ctx, 'pi.cache', LIMITS.gateHoldMs), 'pi'],
  ['pi.compact', piCompact, 'pi'],
  ['pi.compact_auto', piCompactAuto, 'pi'],
  ['long.cache', async (ctx) => {
    const [claude, pi] = await Promise.all([ccCache(ctx, 'long.cache_cc', LIMITS.longHoldMs, LIMITS.longTimeoutS), piCache(ctx, 'long.cache_pi', LIMITS.longHoldMs)]);
    return { facts: { claude_code: claude.facts, pi: pi.facts }, claude_code: claude, pi };
  }, 'long'],
  ['p6.repo', p6Repo],
  ['p6.shadow', p6Shadow],
];
const USAGE = 'usage: node tests/probe-evidence.mjs <out> [--only <part or part.scenario>,...] [--via sdk|adapter|both] [--long] [--cargo]\n'
  + '         [--claude <claude.exe>] [--sdk <node_modules>] [--pi <rpc-entry.js>] [--corpus <folder>]\n       node tests/probe-evidence.mjs --selftest';
export const VIA = ['sdk', 'adapter', 'both'];

export function parseArgs(argv) {
  const a = { only: null, via: 'both', long: false, cargo: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => {
      if (i + 1 >= argv.length) throw new Error(`${k} needs a value`);
      return argv[++i];
    };
    if (k === '--selftest') a.selftest = true;
    else if (k === '--only') a.only = v().split(',').filter(Boolean);
    else if (k === '--via') a.via = v();
    else if (k === '--long') a.long = true;
    else if (k === '--cargo') a.cargo = true;
    else if (k === '--claude') a.claude = v();
    else if (k === '--sdk') a.sdk = v();
    else if (k === '--pi') a.pi = v();
    else if (k === '--corpus') a.corpus = v();
    else if (!k.startsWith('--') && !a.out) a.out = k;
    else throw new Error(`unknown argument ${k}`);
  }
  if (!VIA.includes(a.via)) throw new Error(`--via is one of ${VIA.join(', ')}`);
  if (!a.selftest && !a.out) throw new Error('the out folder is required');
  return a;
}
/** Whether a scenario runs: --only names it or its part; its gate (a runtime, --via, --long, --cargo) is open. */
export function wanted(a, name, gate) {
  const part = name.split('.')[0];
  if (a.only && !a.only.includes(name) && !a.only.includes(part)) return false;
  if (gate === 'claude') return a.via !== 'adapter';
  if (gate === 'adapter') return a.via !== 'sdk';
  if (gate === 'long') return a.long;
  if (gate === 'cargo') return a.cargo;
  return true;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`${e.message}\n${USAGE}`);
    process.exit(2);
  }
  if (args.selftest) return selftest();
  const out = path.resolve(args.out);
  if (fs.existsSync(out) && fs.readdirSync(out).length) {
    console.error(`${out} is not empty\n${USAGE}`);
    process.exit(2);
  }
  fs.mkdirSync(out, { recursive: true });
  const key = `sk-ant-evprobe-${crypto.randomBytes(16).toString('hex')}`;
  const ctx = { args, out, fake: await startFake(key) };
  const report = { probe: 'tests/probe-evidence.mjs', started: new Date().toISOString(), node: process.version, args: { ...args }, pins: {}, scenarios: {}, errors: [] };
  const needs = (gate) => SCENARIOS.some(([n, , g]) => g === gate && wanted(args, n, g));
  if (['claude', 'adapter', 'long', 'sdk'].some(needs)) {
    const exe = path.resolve(args.claude ?? PINS.claude);
    const version = spawnSync(exe, ['--version'], { encoding: 'utf8', windowsHide: true, env: ccEnv(ctx, fresh(path.join(out, 'version-state')), MODELS.first, false, MODELS.window) }).stdout.trim();
    ctx.claude = { exe, version: version.split(' ')[0], sha256: await sha256File(exe) };
    ctx.sdk = await loadSdk(path.resolve(args.sdk ?? PINS.sdk));
    report.pins.claude_code = { ...ctx.claude, said: version, sdk: ctx.sdk.version, sdk_root: ctx.sdk.root };
  }
  if (needs('pi') || needs('long')) {
    const entry = path.resolve(args.pi ?? PINS.pi);
    let d = path.dirname(entry);
    while (!fs.existsSync(path.join(d, 'package.json'))) d = path.dirname(d);
    ctx.pi = { entry, version: readJson(path.join(d, 'package.json')).version };
    report.pins.pi = ctx.pi;
  }
  console.log(`probe-evidence: out ${out}; Claude Code ${ctx.claude?.version ?? '(not run)'}, pi ${ctx.pi?.version ?? '(not run)'}`);
  for (const [name, fn, gate] of SCENARIOS) {
    if (!wanted(args, name, gate)) continue;
    const t0 = Date.now();
    try {
      report.scenarios[name] = { ...(await withTimeout(fn(ctx), LIMITS.scenarioMs + (gate === 'long' ? LIMITS.longHoldMs : 0), name)), ms: Date.now() - t0 };
      console.log(`  ${name}: ran in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    } catch (e) {
      report.scenarios[name] = { error: clip(e?.stack ?? e, 2000), ms: Date.now() - t0 };
      report.errors.push(name);
      console.log(`  ${name}: FAILED to run: ${clip(e?.message ?? e, 300)}`);
      for (const s of [...sessions]) s.abort();
      sessions.clear();
    }
  }
  report.facts = factsOf(report);
  report.canaries = canaries(report);
  report.fake = { requests: ctx.fake.requests.length, wrong_key: ctx.fake.requests.filter((r) => !r.key_ok).length, unattributed: ctx.fake.requests.filter((r) => r.key_ok && !r.count_tokens && r.scenario === null).map((r) => ({ n: r.n, model: r.model, path: r.path })) };
  report.ended = new Date().toISOString();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
  await ctx.fake.close();
  for (const c of [...children]) killTree(c);
  const differs = Object.entries(report.canaries).filter(([, v]) => v === false).map(([k]) => k);
  console.log(`canaries: ${Object.entries(report.canaries).map(([k, v]) => `${k} ${v === null ? 'not seen' : v ? 'holds' : 'DIFFERS'}`).join(', ')}`);
  console.log(`fake model: ${report.fake.requests} requests, ${report.fake.wrong_key} with a wrong key; report: ${path.join(out, 'report.json')}`);
  process.exit(report.errors.length || differs.length ? 1 : 0);
}

// ---------------------------------------------------------------------------------------------------------------------
// Self-test: the probe's own rules, no runtime needed.

async function selftest() {
  const results = [];
  const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail });
  const tool = { name: 'Read', description: 'reads', input_schema: { type: 'object' } };
  const sys = [{ type: 'text', text: 'system '.repeat(50), cache_control: { type: 'ephemeral' } }];
  const u1 = { role: 'user', content: [{ type: 'text', text: 'EVPROBE:x.y first', cache_control: { type: 'ephemeral' } }] };
  const req1 = { model: 'm', tools: [tool], system: sys, messages: [u1] };
  const a1 = { role: 'assistant', content: [{ type: 'text', text: 'done' }] };
  const u2 = { role: 'user', content: [{ type: 'text', text: pushText(1, 2), cache_control: { type: 'ephemeral' } }] };
  const u1plain = { role: 'user', content: [{ type: 'text', text: 'EVPROBE:x.y first' }] };
  const req2 = { model: 'm', tools: [tool], system: sys, messages: [u1plain, a1, u2] };
  {
    const store = new Map();
    const c1 = cacheLookup(store, req1, 0);
    const c2 = cacheLookup(store, req2, 10_000);
    check('cache: the request after a push reads the earlier prefix, its breakpoint moved', c2.read_hash === c1.last_bp_hash && c2.read_tokens === c1.last_bp_tokens, JSON.stringify({ c1: c1.last_bp_tokens, c2: c2.read_tokens }));
  }
  {
    const store = new Map();
    cacheLookup(store, req1, 0);
    const c2 = cacheLookup(store, req2, CACHE_RULES.ttl_ms['5m'] + 60_000);
    check('cache: an entry past its 5-minute ttl is not read', c2.read_tokens === 0);
  }
  {
    const store = new Map();
    const long = { ...req1, messages: [{ role: 'user', content: [{ type: 'text', text: 'EVPROBE:x.y first', cache_control: { type: 'ephemeral', ttl: '1h' } }] }] };
    cacheLookup(store, long, 0);
    const c2 = cacheLookup(store, req2, 6 * 60_000);
    check('cache: a 1-hour entry is read after 6 minutes', c2.read_tokens > 0);
  }
  {
    const store = new Map();
    cacheLookup(store, req1, 0);
    const c2 = cacheLookup(store, { ...req2, system: [{ type: 'text', text: 'another system', cache_control: { type: 'ephemeral' } }] }, 1000);
    check('cache: a changed system text reads nothing', c2.read_tokens === 0);
  }
  {
    const store = new Map();
    const c1 = cacheLookup(store, req1, 0);
    const many = Array.from({ length: CACHE_RULES.lookback + 2 }, (_, i) => ({ type: 'text', text: `pad ${i}` }));
    const c2 = cacheLookup(store, { ...req2, messages: [u1plain, { role: 'assistant', content: many }, u2] }, 1000);
    check('cache: a breakpoint more than lookback blocks on reaches only the nearer one (the system text)', c2.read_hash !== c1.last_bp_hash && c2.read_tokens === c1.breakpoints[0].tokens);
  }
  {
    const store = new Map();
    cacheLookup(store, req1, 0);
    check('cache: another model reads nothing', cacheLookup(store, { ...req2, model: 'other' }, 1000).read_tokens === 0);
  }
  {
    const v = viewOf(req2);
    check('view: the scenario, the push in the last user message, the pushes counted', v.scenario === 'x.y' && v.lastUserText.includes(MARKS.push) && v.pushes === 1 && !v.compaction);
    const after = viewOf({ messages: [{ role: 'user', content: 'This session is being continued. <summary>EVPROBE:a.b PROBE-SUMMARY</summary>' }, { role: 'user', content: 'go on' }] });
    check('view: a compaction summary carries the scenario on', after.scenario === 'a.b');
    const tr = viewOf({ messages: [u1plain, { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'summary of a file' }] }] }] });
    check('view: tool results are read, and a result that says summary is no compaction', tr.results.length === 1 && !tr.compaction && tr.lastUserText.includes('summary of a file'));
  }
  check('compaction: a request whose last text asks for a summary is one', isCompaction(`${'x'.repeat(2000)} Your task is to create a detailed summary of the conversation so far.`));
  check('compaction: pi\'s summarizer, by its short system text, is one', isCompaction(`<conversation>\n[User]: EVPROBE:pi.compact hi\n</conversation>\n\nCreate a concise checkpoint of the user's request.\n${'## Part\n'.repeat(600)}`, 'You are a context summarization assistant.'));
  check('compaction: a long main system text that says summary makes none', !isCompaction('EVPROBE:x.y hi', `${'x'.repeat(LIMITS.compactionSystemChars)} summary`));
  check('compaction: the probe\'s own prompts and texts are none', !isCompaction(`${MARKS.scenario}cc.compact Turn after compaction 1.`) && !isCompaction(pushText(3, 16)) && !isCompaction(`${MARKS.scenario}x.y ${MARKS.recap}: done`));
  {
    const body = { system: `system ${MARKS.push}`, messages: [u1plain, a1, u2] };
    const sites = markerSites(body, MARKS.push);
    check('sites: a marker in the messages, never the system text', sites.length === 1 && sites[0].message === 2 && sites[0].role === 'user' && sites[0].block === 'text' && sites[0].of === 3);
    const tr = markerSites({ messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: `x ${MARKS.batch}` }] }] }, MARKS.batch);
    check('sites: a marker inside a tool result is found as the tool result', tr.length === 1 && tr[0].block === 'tool_result');
  }
  {
    const node = RUNNERS_SPEC.find((r) => r.id === 'node_test');
    const cargo = RUNNERS_SPEC.find((r) => r.id === 'cargo');
    const tap = '# tests 4\n# suites 0\n# pass 2\n# fail 1\n# cancelled 0\n# skipped 1\n# todo 0\n';
    check('runners: node_test reads tap counts', matchesCounts(runnerCounts(node, tap)));
    const info = String.fromCharCode(0x2139);
    const spec = `${info} tests 4\n${info} pass 2\n${info} fail 1\n${info} skipped 1\n`;
    const c = runnerCounts(node, spec);
    check('runners: a count no line matches is null, not 0', c.passed === null && c.failed === null);
    const out = 'running 4 tests\ntest result: FAILED. 2 passed; 1 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.01s\n';
    check('runners: cargo reads its result line', matchesCounts(runnerCounts(cargo, out)));
    const two = `${out}test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out\n`;
    const c2 = runnerCounts(cargo, two);
    check('runners: counts are summed over lines', c2.passed === 5 && c2.failed === 1 && c2.skipped === 1);
    check('runners: zero tests is 0, not null', runnerCounts(cargo, 'test result: ok. 0 passed; 0 failed; 0 ignored;').passed === 0);
    check('runners: the command patterns', new RegExp(cargo.command).test('cargo test --offline -j 1') && new RegExp(node.command).test('node --test a.mjs') && !new RegExp(node.command).test('node test.mjs'));
  }
  {
    const sizes = { 'a.txt': 10, 'big.bin': SNAPSHOT.max_file_bytes + 1, 'edge.bin': SNAPSHOT.max_file_bytes };
    const ex = excludesFor(Object.keys(sizes), (k) => sizes[k]);
    check('snapshots: only files over the limit are left out', ex.big.length === 1 && ex.big[0] === 'big.bin' && ex.pathspecs[0] === ':(exclude,literal)big.bin');
  }
  {
    const r = (n, at, marks) => ({ n, at, markers: Object.fromEntries(marks.map((m) => [m, [{ message: m === MARKS.push ? 2 : 3 }]])) });
    const merged = { n: 2, at: 20, markers: { [MARKS.push]: [{ message: 2 }], [MARKS.user]: [{ message: 2 }] } };
    check('user: merged', userVerdict([merged], 10, 100, MARKS.push, MARKS.user).verdict === 'merged');
    check('user: together (one request, two messages)', userVerdict([r(2, 20, [MARKS.push, MARKS.user])], 10, 100, MARKS.push, MARKS.user).verdict === 'together');
    check('user: after the push, same turn', userVerdict([r(2, 20, [MARKS.push]), r(3, 30, [MARKS.user])], 10, 100, MARKS.push, MARKS.user).verdict === 'after_push');
    check('user: held for the next turn', userVerdict([r(2, 20, [MARKS.push]), r(3, 130, [MARKS.user])], 10, 100, MARKS.push, MARKS.user).verdict === 'held');
    check('user: dropped', userVerdict([r(2, 20, [MARKS.push])], 10, 100, MARKS.push, MARKS.user).verdict === 'dropped');
  }
  {
    const none = { settle: { kind: 'none' }, batch_context: 'none', compaction_context: 'none' };
    const native = { settle: { kind: 'native' }, batch_context: 'native', compaction_context: 'native' };
    const zero = { settle: 0, settle_works: false, batch: 0, batch_works: false, compacted: 0, compacted_works: false };
    const all = { settle: 2, settle_works: true, batch: 1, batch_works: true, compacted: 1, compacted_works: true };
    const v0 = v2CapsVerdict(none, zero);
    check('via adapter: absent where the adapter reports none is a result', Object.values(v0).every((x) => x === 'absent (declared none)'));
    check('via adapter: absent where it reports native differs', Object.values(v2CapsVerdict(native, zero)).every((x) => x.startsWith('differs')));
    check('via adapter: present and working where native', Object.values(v2CapsVerdict(native, all)).every((x) => x === 'present'));
    check('via adapter: sent though declared none differs', v2CapsVerdict(none, all).settle.startsWith('differs'));
    // A report that leaves a field out narrows nothing: the declaration holds (§2.2).
    check('via adapter: a field the report leaves out is the declaration\'s', Object.values(v2CapsVerdict({}, all, native)).every((x) => x === 'present'));
    check('via adapter: the report narrows the declaration', v2CapsVerdict({ settle: { kind: 'none' } }, zero, native).settle === 'absent (declared none)');
  }
  {
    const pre = { n: 1, at: 1, cache: { last_bp_hash: 'h1', last_bp_tokens: 100, breakpoints: [] } };
    const post = { n: 2, at: 20, cache: { read_hash: 'h1', read_tokens: 100, write_tokens: 5, breakpoints: [] } };
    check('cache verdict: reads', cacheVerdict([pre, post], 5, 10).verdict === 'reads the cache');
    check('cache verdict: does not read', cacheVerdict([pre, { ...post, cache: { ...post.cache, read_hash: null, read_tokens: 0 } }], 5, 10).verdict === 'does not read the cache');
  }
  {
    const rep = { scenarios: { 'cc.settle': { facts: { stops: [{ final_seen: true, keys: [] }], prompt_ids: [] } } } };
    check('canaries: H13 is never "differs"', canaries(rep).H13 === null);
    check('canaries: not run is null', canaries({ scenarios: {} }).H2 === null);
  }
  {
    const a = parseArgs(['x', '--only', 'cc.settle,pi', '--via', 'sdk']);
    check('args: only and via', wanted(a, 'cc.settle', 'claude') && wanted(a, 'pi.wait', 'pi') && !wanted(a, 'cc.cap', 'claude') && !wanted(a, 'ccv2.turn', 'adapter'));
    check('args: --long and --cargo gate their scenarios', !wanted(parseArgs(['x']), 'long.cache', 'long') && wanted(parseArgs(['x', '--cargo']), 'p5.cargo', 'cargo'));
    let threw = false;
    try {
      parseArgs(['x', '--via', 'neither']);
    } catch {
      threw = true;
    }
    check('args: an unknown --via is refused', threw);
  }
  {
    const fake = await startFake('k1');
    fake.handlers.set('t.one', (v) => say(`saw ${v.pushes}`));
    const post = (key, body) => fetch(`${fake.url}/v1/messages`, { method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const bad = await post('k2', { model: 'm', messages: [] });
    const good = await (await post('k1', { model: 'm', messages: [{ role: 'user', content: 'EVPROBE:t.one hi' }] })).json();
    const comp = await (await post('k1', { model: 'm', messages: [{ role: 'user', content: 'EVPROBE:t.one hi' }, { role: 'user', content: 'Write a summary of the conversation.' }] })).json();
    const sse = await (await post('k1', { model: 'm', stream: true, messages: [{ role: 'user', content: 'EVPROBE:t.one hi' }] })).text();
    await fake.close();
    check('fake: a wrong key is refused', bad.status === 401);
    check('fake: the scenario answers', good.content?.[0]?.text === 'saw 0');
    check('fake: a compaction is answered with a summary that names the scenario', comp.content?.[0]?.text.includes(`${MARKS.scenario}t.one`) && comp.content[0].text.includes(MARKS.recap));
    check('fake: SSE ends with message_stop', sse.includes('event: message_start') && sse.trim().endsWith('data: {"type":"message_stop"}'));
    check('fake: each request recorded with its cache view', fake.requests.filter((r) => r.key_ok).length === 3 && fake.requests.every((r) => !r.key_ok || r.cache));
  }
  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.ok || !r.detail ? '' : `: ${r.detail}`}`);
  console.log(`\nselftest: ${results.length - failed.length}/${results.length}`);
  process.exit(failed.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  main().catch((e) => {
    console.error(e?.stack ?? e);
    for (const s of [...sessions]) s.abort();
    for (const c of [...children]) killTree(c);
    process.exit(1);
  });
}
