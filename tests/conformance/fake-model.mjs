// The conformance kit's scripted model (docs/runtime-spec.md §9.1): an Anthropic Messages server (JSON and SSE) on
// 127.0.0.1, grown from tests/fake-anthropic.mjs. A scenario's script is neutral steps, one model response each ("a call
// of class `write` with these facets", "text", "end with `max_tokens`"); the fake renders a call into the runtime's own
// tool name and input by inverting its tool map (a pointer facet becomes an input key, `each` an array), choosing the
// first tool of the class among the tools the request offers; the runtime's kit profile adds what a tool needs that no
// facet says (`extra_input`). A step the fake cannot render fails its scenario; it never passes for want of a tool, but
// for a call marked `optional`, which is left out (and recorded) where the session offers no tool for it. A step with
// `stream_ms` sends its text a word at a time over that long, the first time it is served (interrupt.streaming).
//
// The conversation of a scenario is the one whose first user message holds `KIT:<run id>`; its step is the number of
// assistant messages already in it. A sub-agent's conversation whose first message holds a script's `sub.mark` plays
// that script's sub-agent steps the same way (sub_agent.identity). Any other request (a sub-agent's, a title), and any
// request on a side model the kit named (`fake.side(model)`: the task's secondary model, which OpenCode asks for a title
// with the user's first message in it), is answered with plain text. Every
// request is recorded: its model, effort, thinking and speed fields, its tools (and a provider-side tool's type) with their
// input schemas' keys, the text of its messages (where a marker or a secret would show), whether it carried the run's
// key, and which of the strings the kit watches for (`fake.watch`) its whole body holds (a context file's marker in a
// system prompt, a skill's in a tool's description: isolation.parts).
// A step may fail instead of answering (`fail`: the model service's errors, each served once and the last again for
// every later request of that step, turn_end.reasons): the status, Anthropic's error type for it (ERROR_TYPES) or the
// step's own, and the step's words, in Anthropic's error shape. A script with `repeat` serves its last step for every
// later request of its run (a runtime that retries, recovers or compacts asks the same step again).
// The runtimes of this kit speak Anthropic Messages to the fake (their entries' gateway formats and own-login recipes);
// OpenAI Chat, Responses and Gemini formats come with the milestones that need them (MR.10, MR.11).

import http from 'node:http';
import crypto from 'node:crypto';

/** What every response reports as usage unless a step says otherwise (§3.5's units are checked against it). */
export const DEFAULT_USAGE = { input_tokens: 25, output_tokens: 12, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
/** The text the fake answers a request outside the scenario's conversation with. */
export const SIDE_TEXT = 'KIT-SIDE-OK';
/** How long the fake keeps a request it was told to hold (`hold_ms`) at most. */
export const HOLD_MAX_MS = 120_000;
/** Anthropic's error type for each status the kit scripts (a step's `fail` may name its own). */
export const ERROR_TYPES = { 400: 'invalid_request_error', 401: 'authentication_error', 403: 'permission_error', 413: 'request_too_large', 429: 'rate_limit_error', 500: 'api_error', 529: 'overloaded_error' };

const MARK = /KIT:([A-Za-z0-9._-]+)/;

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((b) => (b.type === 'text' ? b.text : b.type === 'tool_result' ? textOf(b.content) : b.type === 'tool_use' ? JSON.stringify(b.input ?? {}) : '')).join('\n');
}

/** The run id a request belongs to: the marker in its first user message, else null. */
export function runOf(body) {
  const first = (body.messages ?? []).find((m) => m.role === 'user');
  const m = first && MARK.exec(textOf(first.content));
  return m ? m[1] : null;
}

/** The tool results of a request, in order: {id, is_error, text}. */
export function toolResults(body) {
  const out = [];
  for (const m of body.messages ?? []) {
    if (m.role !== 'user' || !Array.isArray(m.content)) continue;
    for (const b of m.content) if (b.type === 'tool_result') out.push({ id: b.tool_use_id, is_error: !!b.is_error, text: textOf(b.content) });
  }
  return out;
}

/** The pointer `/input/<key>/...` as a path of keys into the input, or null for a pointer the fake cannot write. */
function inputPath(ptr) {
  if (typeof ptr !== 'string' || !ptr.startsWith('/input/')) return null;
  return ptr.slice('/input/'.length).split('/').map((t) => t.replace(/~1/g, '/').replace(/~0/g, '~'));
}
function put(obj, keys, value) {
  let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ??= {};
  o[keys.at(-1)] = value;
}
/** One expression of a rule's facets, written back into an input: a pointer, `first` (its first pointer); a constant
 *  and a capture write nothing. False when the facet cannot be written there. */
function write(input, expr, value) {
  if (value === undefined || value === null) return true;
  if (expr && typeof expr === 'object' && !Array.isArray(expr)) {
    if ('const' in expr) return true;
    if (Array.isArray(expr.first)) return write(input, expr.first[0], value);
    return false;
  }
  if (typeof expr === 'string' && /^\{[a-z_][a-z0-9_]*\}$/.test(expr)) return true;
  const keys = inputPath(expr);
  if (!keys) return false;
  put(input, keys, value);
  return true;
}
/** A list element's fields written back through an `each`'s item (pointers relative to the element). */
function writeItem(item, fields) {
  const el = {};
  for (const [k, ptr] of Object.entries(item)) {
    if (fields[k] === undefined || ptr && typeof ptr === 'object') continue;
    if (typeof ptr !== 'string' || !ptr.startsWith('/')) return null;
    put(el, ptr.slice(1).split('/'), fields[k]);
  }
  return el;
}

/** The input a rule's facets make of `facets` (§1.2's names), or null when one of them cannot be written, or when the
 *  call gives a facet the rule does not read (another tool of the class reads it: Grep's content pattern is no Glob's). */
export function invert(rule, facets) {
  const input = {};
  const rf = rule.facets ?? {};
  const target = facets.targets?.[0];
  const writes = rule.class === 'write' || rule.class === 'edit';
  const used = new Set(Object.keys(rf).map((n) => (n === 'path' && !writes ? 'paths' : ['path', 'to', 'content', 'diff', 'change', 'edits', 'cell'].includes(n) ? 'targets' : n)));
  if (Object.keys(facets).some((k) => facets[k] !== undefined && !used.has(k))) return null;
  for (const [name, expr] of Object.entries(rf)) {
    let ok = true;
    if (name === 'paths' || (name === 'path' && !writes)) {
      const v = facets.paths?.[0];
      if (Array.isArray(expr)) ok = write(input, expr[0], v);
      else if (expr && typeof expr === 'object' && expr.each) ok = facets.paths ? write(input, expr.each, facets.paths.map((p) => (expr.item === '' ? p : writeItem({ v: expr.item }, { v: p })))) : true;
      else ok = write(input, expr, v);
    } else if (['path', 'to', 'content', 'diff', 'change'].includes(name)) {
      ok = name === 'change' || write(input, expr, target?.[name]);
    } else if (name === 'edits') {
      const edits = target?.edits ?? [];
      if (expr.one) {
        const e = edits[0];
        if (e) ok = write(input, expr.one.old, e.old) && write(input, expr.one.new, e.new) && (expr.one.all === undefined || write(input, expr.one.all, e.all));
      } else if (expr.each) {
        const items = edits.map((e) => writeItem(expr.item, e));
        ok = !items.includes(null) && write(input, expr.each, items);
      }
    } else if (name === 'cell') {
      for (const [k, ptr] of Object.entries(expr)) ok &&= write(input, ptr, target?.cell?.[k]);
    } else if (name === 'targets') {
      ok = false;
    } else {
      ok = write(input, expr, facets[name]);
    }
    if (!ok) return null;
  }
  return input;
}

/** The tool name a rule's `tool` pattern makes with the captures the facets give, or null. */
function nameOf(rule, facets) {
  const pat = rule.match?.tool;
  if (typeof pat !== 'string' || pat.includes('*')) return null;
  const caps = {};
  for (const [facet, expr] of Object.entries(rule.facets ?? {})) {
    const m = typeof expr === 'string' && /^\{([a-z_][a-z0-9_]*)\}$/.exec(expr);
    if (m) caps[m[1]] = facets[facet];
  }
  let missing = false;
  const name = pat.replace(/\{([a-z_][a-z0-9_]*)\}/g, (_, c) => (typeof caps[c] === 'string' ? caps[c] : ((missing = true), '')));
  return missing ? null : name;
}

/** A neutral call rendered for a runtime: its map's first rule of the class whose tool the request offers. `extra` is
 *  the profile's input for the class (what no facet says), `input` the step's own. A call that names its tool
 *  (`tool_name`: the app's own question tool as the runtime names it) takes that tool's rule; one that names a tool it
 *  is not (`not_tool`: the runtime's own question tool, not the app's) skips that one. Null when nothing renders. */
export function renderCall(map, call, offered, extra = {}) {
  for (const rule of map.rules) {
    if (rule.class !== call.class || !rule.match?.tool || Object.keys(rule.match).length !== 1) continue;
    const name = nameOf(rule, call.facets ?? {});
    if (!name || !offered.has(name) || (call.tool_name && name !== call.tool_name) || name === call.not_tool) continue;
    const input = invert(rule, call.facets ?? {});
    if (!input) continue;
    return { name, input: { ...extra, ...input, ...(call.input ?? {}) } };
  }
  return null;
}

/** A text the fake streams slowly (a step's `stream_ms`), word by word, so the kit can interrupt mid-answer
 *  (interrupt.streaming): the pause before its first word. */
export const STREAM = { FIRST_MS: 300 };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** The answer as Anthropic's event stream. `slowMs`: its text is spread over that long; a client that leaves first is
 *  written nothing more. */
async function sse(res, msg, slowMs = 0) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  let gone = false;
  res.on('close', () => (gone = true));
  const ev = (type, data) => !gone && res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const { usage } = msg;
  ev('message_start', { message: { ...msg, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } } });
  for (const [i, b] of msg.content.entries()) {
    if (b.type === 'text') {
      ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
      const words = slowMs ? b.text.split(/(?<= )/) : [b.text];
      if (slowMs) await pause(STREAM.FIRST_MS);
      for (const w of words) {
        if (gone) return;
        ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: w } });
        if (slowMs) await pause(slowMs / words.length);
      }
    } else {
      ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
      ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    }
    ev('content_block_stop', { index: i });
  }
  ev('message_delta', { delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } });
  ev('message_stop', {});
  if (!gone) res.end();
}

/** A step's failure as Anthropic's API answers it: the status, its headers (the step's, a `retry-after` say), and the
 *  error object (`type` by ERROR_TYPES unless the step names its own). */
export function errorAnswer(f) {
  return { status: f.status, headers: { 'content-type': 'application/json', ...(f.headers ?? {}) }, body: { type: 'error', error: { type: f.type ?? ERROR_TYPES[f.status], message: f.message ?? `kit: a scripted ${f.status}` } } };
}

/** The fake model. `key`: the only key it accepts (`x-api-key`). `fake.script(run, {steps, map, extra, repeat})` sets a
 *  run's script; `fake.watch(...strings)` names strings to look for in every request's body; `fake.requests` records
 *  every request; `fake.failures` the steps that did not render. */
export function startFakeModel(key) {
  const fake = { key, requests: [], failures: [], scripts: new Map(), sides: new Set(), url: '', slowServed: new Set(), served: new Map(), watched: new Set() };
  fake.script = (run, s) => fake.scripts.set(run, s);
  fake.side = (model) => fake.sides.add(model);
  fake.watch = (...strings) => strings.forEach((x) => fake.watched.add(x));
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      const keyOk = req.headers['x-api-key'] === key || req.headers.authorization === `Bearer ${key}`;
      let j = {};
      try { j = JSON.parse(body); } catch {}
      // A request on a side model is no step of a scenario, whatever its messages hold.
      const side = fake.sides.has(j.model);
      const run = side ? null : runOf(j);
      const rec = {
        n: fake.requests.length + 1, path: req.url, key_ok: keyOk, run, model: j.model, stream: !!j.stream,
        effort: j.output_config?.effort ?? null, thinking: j.thinking ?? null, speed: j.speed ?? null,
        tools: (j.tools ?? []).map((t) => ({ name: t.name, type: t.type ?? null, keys: Object.keys(t.input_schema?.properties ?? {}), deferred: !!t.defer_loading })),
        text: (j.messages ?? []).map((m) => textOf(m.content)).join('\n'), results: toolResults(j), step: null, at: Date.now(),
        first: textOf((j.messages ?? []).find((m) => m.role === 'user')?.content),
        watched: [...fake.watched].filter((w) => body.includes(w)),
      };
      fake.requests.push(rec);
      if (!keyOk) {
        res.writeHead(401, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'kit: wrong key' } }));
      }
      if (req.url.startsWith('/v1/messages/count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ input_tokens: 42 }));
      }
      rec.side = side;
      // A sub-agent's conversation (its first message holds a script's `sub.mark`) plays that script's sub-agent steps.
      const sub = !run && !side ? [...fake.scripts.entries()].find(([, x]) => x.sub && rec.first?.includes(x.sub.mark)) : null;
      if (sub) rec.sub = sub[0];
      const s = run ? fake.scripts.get(run) : sub ? { ...sub[1], steps: sub[1].sub.steps } : null;
      const step = s ? (j.messages ?? []).filter((m) => m.role === 'assistant').length : null;
      rec.step = step;
      const want = s ? s.steps[step] ?? (s.repeat ? s.steps.at(-1) : { text: 'KIT-DONE' }) : { text: SIDE_TEXT };
      // A slow step is slow the first time it is served (a runtime that dropped the interrupted answer asks it again).
      const slowKey = `${run ?? rec.sub}:${step}`;
      const slowMs = want.stream_ms && !fake.slowServed.has(slowKey) ? want.stream_ms : 0;
      if (slowMs) {
        fake.slowServed.add(slowKey);
        rec.streaming = Date.now();
      }
      if (want.hold_ms) await new Promise((r) => setTimeout(r, Math.min(want.hold_ms, HOLD_MAX_MS)));
      // A step that fails: its failures in order, the last for every later request of the step.
      if (want.fail) {
        const n = fake.served.get(slowKey) ?? 0;
        fake.served.set(slowKey, n + 1);
        const a = errorAnswer(want.fail[Math.min(n, want.fail.length - 1)]);
        rec.failed = a.status;
        rec.reply = [`error ${a.status}`];
        res.writeHead(a.status, a.headers);
        return res.end(JSON.stringify(a.body));
      }
      const offered = new Set((j.tools ?? []).map((t) => t.name));
      const content = [];
      for (const c of want.calls ?? []) {
        const r = c.tool ? { name: c.tool, input: c.input ?? {} } : renderCall(s.map, c, offered, s.extra?.[c.class]);
        // A call the step may leave out when the session offers no tool for it (a sub-agent without a question tool).
        if (!r && c.optional) {
          rec.left_out = [...(rec.left_out ?? []), c.class];
          continue;
        }
        if (!r) {
          fake.failures.push({ run, step, class: c.class, offered: [...offered] });
          content.push({ type: 'text', text: `KIT-UNRENDERED ${c.class}` });
          continue;
        }
        content.push({ type: 'tool_use', id: `toolu_kit_${crypto.randomBytes(6).toString('hex')}`, name: r.name, input: r.input });
      }
      if (want.text) content.push({ type: 'text', text: want.text });
      const calls = content.some((b) => b.type === 'tool_use');
      const stop = want.end ?? (calls ? 'tool_use' : 'end_turn');
      rec.reply = content.map((b) => (b.type === 'tool_use' ? b.name : 'text'));
      const usage = { ...DEFAULT_USAGE, ...(want.usage ?? {}) };
      const msg = { id: `msg_kit_${rec.n}`, type: 'message', role: 'assistant', model: j.model, content, stop_reason: stop, stop_sequence: null, usage };
      if (j.stream) return sse(res, msg, slowMs);
      if (slowMs) await pause(slowMs);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(msg));
    });
  });
  fake.ready = new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    fake.url = `http://127.0.0.1:${server.address().port}`;
    resolve(fake);
  }));
  fake.close = () => new Promise((r) => server.close(() => r()));
  fake.server = server;
  return fake;
}
