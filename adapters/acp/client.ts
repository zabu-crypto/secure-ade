// The ACP client side of the ACP adapter (docs/runtime-spec.md §5.3 "Mapping"): an ACP v1 agent's session updates
// as host protocol v2 events, the ledger of its tool calls (which reached the core before they ran, which ran
// unasked), its permission requests and `fs` calls as v2 `tool_call` requests, its forms as v2 `question`s, its token
// counts in v2's units. Pure, apart from the ledger's own state: main.ts does the talking, the tests read these.

import path from 'node:path';
import type {
  ElicitationPropertySchema, ElicitationSchema, PermissionOption, RequestPermissionResponse, SessionUpdate, ToolCallUpdate,
} from '@agentclientprotocol/sdk/unstable';
import type { AgentEvent, Answer, QuestionView, Tokens, TurnReason } from '../shared/protocol.ts';

/** Characters of a tool result the core sees (`result.preview`), as the other adapters send them. */
export const PREVIEW_CHARS = 1500;
/** ACP's stop reasons as v2's turn-end reasons (§5.3); one ACP does not name is `other`. `cancelled` is an
 *  interrupt: main.ts tells it from a turn the agent ended after a refusal (`DENIED_*`). */
export const STOP_REASONS: Readonly<Record<string, TurnReason>> = {
  end_turn: 'completed', max_tokens: 'limit_tokens', max_turn_requests: 'limit_turns', refusal: 'refused', cancelled: 'interrupted',
};
/** A tool call's statuses after which it has run. Not `in_progress`: OpenCode marks a call `in_progress` before it asks
 *  about it (seen on 2.6.7), so a call is known to have run unasked only when it ends. */
export const END_STATUSES: readonly string[] = ['completed', 'failed'];
/** ACP's plan statuses in v2's words. */
export const PLAN_STATUS: Readonly<Record<string, 'pending' | 'in_progress' | 'done'>> = { pending: 'pending', in_progress: 'in_progress', completed: 'done' };
/** A compaction's ACP status that starts it; every other ends it. ACP says nothing of why one ran. */
export const COMPACTION_START = 'in_progress';
export const COMPACTION_REASON = 'auto';
/** The permission options the adapter picks (D7: never a grant wider than the one call). */
export const ALLOW_ONCE = 'allow_once';
export const REJECT_ONCE = 'reject_once';
/** The question card's limits (crates/ade-core/src/controls.rs `QUESTIONS_MIN` to `OPTIONS_MAX`, F31): a form beyond
 *  them is declined (§5.3, §12.5 item 11). */
export const CARD = { questionsMin: 1, questionsMax: 4, optionsMin: 2, optionsMax: 4 } as const;
/** The question tool among the app tools (§3.6): it asks through `question`, not `app_tool`. */
export const ASK_USER = 'ask_user';

/** Model text: the core's refusals as the message that continues a turn the agent ended on them (OpenCode ends a
 *  prompt at a rejected call, E10), and what stands for a refusal the adapter made itself. */
export const DENIED_HEAD = 'Secure ADE refused these tool calls, so they did not run:';
export const DENIED_TAIL = 'Continue the task without them.';
export const NO_ONCE = 'This agent offered only a lasting permission for this call; Secure ADE allows one call at a time.';
/** Model text: the user's answers as the question tool's text (the same words as the pi adapter's), and what the
 *  model gets when no one could be asked. */
export const ANSWER_INTRO = 'User has answered your questions: ';
export const ANSWER_JOIN = ', ';
export const ANSWER_END = ". You can now continue with the user's answers in mind.";
export const NOT_ASKED = 'Secure ADE could not ask the user this question. Decide yourself and say what you assumed.';

// ----------------------------------------------------------------------------- tool calls

/** What the adapter knows of one tool call of the agent's: the fields of every update so far, merged. */
export type Call = {
  id: string; name?: string | null; title?: string | null; kind?: string | null; status?: string | null;
  rawInput?: unknown; rawOutput?: unknown; locations?: { path: string; line?: number | null }[] | null; content?: unknown[] | null;
  /** A request about it reached the core before it ended (its permission request, or an `fs` call on its path). */
  gated: boolean;
  /** Its `call` or `call_observed` went out; and its `result`. */
  reported: boolean;
  ended: boolean;
};

/** The call as v2 names it (§5.3): the tool is the agent's programmatic name, else its title; the input its raw
 *  input; the hints ACP's own description (kind, title, locations, content: a diff for an edit). */
export function callFields(c: Call): { call_id: string; tool: string; input: unknown; hints: object } {
  return {
    call_id: c.id, tool: String(c.name ?? c.title ?? ''), input: c.rawInput ?? {},
    hints: { ...(c.kind ? { kind: c.kind } : {}), ...(c.title ? { title: c.title } : {}), ...(c.locations ? { locations: c.locations } : {}), ...(c.content ? { content: c.content } : {}) },
  };
}

/** A tool result's content as text for the core, cut at PREVIEW_CHARS: its text blocks, the files of its diffs, else
 *  its raw output. */
export function preview(c: Pick<Call, 'content' | 'rawOutput'>): string {
  const parts = (c.content ?? []).map((x) => {
    const i = x as { type?: string; content?: { type?: string; text?: string }; path?: string };
    if (i.type === 'content') return i.content?.type === 'text' ? String(i.content.text ?? '') : `[${i.content?.type}]`;
    if (i.type === 'diff') return `[diff ${i.path}]`;
    return `[${i.type}]`;
  });
  const s = parts.length ? parts.join('\n') : typeof c.rawOutput === 'string' ? c.rawOutput : c.rawOutput === undefined ? '' : JSON.stringify(c.rawOutput);
  return s.length > PREVIEW_CHARS ? s.slice(0, PREVIEW_CHARS) + `\n… (${s.length - PREVIEW_CHARS} more chars)` : s;
}

const samePath = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** The v2 units of an ACP token count (§3.5, D28): ACP's input holds the cache reads and writes (its token-usage RFD)
 *  unless the entry says the agent counts them apart; its output holds the reasoning, as v2's does. */
export function tokensOf(u: { totalTokens?: number | null; inputTokens?: number | null; outputTokens?: number | null; thoughtTokens?: number | null; cachedReadTokens?: number | null; cachedWriteTokens?: number | null }, inputWithCache: boolean): Tokens {
  const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
  const read = n(u.cachedReadTokens);
  const write = n(u.cachedWriteTokens);
  const output = n(u.outputTokens);
  const input = typeof u.inputTokens === 'number' ? n(u.inputTokens) : Math.max(0, n(u.totalTokens) - output);
  return {
    input: Math.max(0, input - (inputWithCache ? read + write : 0)), output,
    ...(read ? { cache_read: read } : {}), ...(write ? { cache_write: write } : {}),
    ...(typeof u.thoughtTokens === 'number' ? { reasoning: n(u.thoughtTokens) } : {}),
  };
}

/** One session's updates as v2 events, with the ledger of its tool calls. Text arrives in chunks: each chunk is a
 *  `text_delta`, and the message's whole `text` follows when the turn moves on (a thought, a tool call, a plan, a
 *  message of another id) or the prompt ends (`flush`). Updates that may come at any time (usage, notices) do not end
 *  it. */
export class Ledger {
  readonly calls = new Map<string, Call>();
  private text: { id: string; parts: string[] } | null = null;
  private thought: string[] | null = null;
  private seq = 0;
  private responses = 0;
  private fsSeq = 0;
  /** The last whole message of the agent's (turn_end's `text`). */
  lastText = '';
  /** `token_usage` updates seen since main.ts last reset it (it then leaves out the prompt's own total). */
  tokenUsages = 0;
  /** How the agent counts input tokens (options.ts `Recipe.usage`). */
  private readonly inputWithCache: boolean;
  /** Calls of the app's tools the relay saw before the agent reported them (`relayed`): the agent's call of that tool, with
   *  those arguments where it says them, is that request's when it comes. */
  private relays: { tool: string; args: string }[] = [];
  constructor(inputWithCache: boolean) {
    this.inputWithCache = inputWithCache;
  }

  /** The text and thought under way, ended. */
  flush(): AgentEvent[] {
    return [...this.endThought(), ...this.endText()];
  }

  private endText(): AgentEvent[] {
    const t = this.text;
    this.text = null;
    if (!t) return [];
    this.lastText = t.parts.join('');
    return this.lastText ? [{ kind: 'text', message_id: t.id, text: this.lastText }] : [];
  }

  private endThought(): AgentEvent[] {
    const t = this.thought;
    this.thought = null;
    return t ? [{ kind: 'thinking', text: t.join('') }] : [];
  }

  /** A tool call's new fields, merged; a new one is added. */
  private merge(u: ToolCallUpdate): Call {
    const c = this.calls.get(u.toolCallId) ?? { id: u.toolCallId, gated: false, reported: false, ended: false };
    for (const k of ['name', 'title', 'kind', 'status', 'rawInput', 'rawOutput', 'locations', 'content'] as const) {
      if (u[k] !== undefined && u[k] !== null) (c as Record<string, unknown>)[k] = u[k];
    }
    this.calls.set(c.id, c);
    return c;
  }

  /** A call's end: it ran with no request before it (`call_observed`, §2.3) unless one came, then its `result`. */
  private progress(c: Call): AgentEvent[] {
    if (c.ended || !c.status || !END_STATUSES.includes(c.status)) return [];
    c.ended = true;
    const out: AgentEvent[] = [];
    if (!c.reported) {
      c.reported = true;
      out.push({ kind: 'call_observed', ...callFields(c) });
    }
    out.push({ kind: 'result', call_id: c.id, is_error: c.status === 'failed', preview: preview(c) });
    return out;
  }

  /** A permission request about a call (merged with what the updates said): its `call` goes out now, before the
   *  request, unless it already ended. */
  gate(u: ToolCallUpdate): { call: Call; events: AgentEvent[] } {
    const events = this.flush();
    const c = this.merge(u);
    c.gated = true;
    if (!c.reported) {
      c.reported = true;
      events.push({ kind: 'call', ...callFields(c) });
    }
    return { call: c, events };
  }

  /** A call of the app's own tool reached the relay (MCP `tools/call`, R2): the agent's call of it that has not ended,
   *  by its arguments where they tell it apart, is a request to the core, not a call that ran unasked (§2.3). Its
   *  `call` goes out now, so its end sends only its `result`. A call the agent reports only after it ran is left as
   *  it is. */
  relayed(tool: string, args: unknown): AgentEvent[] {
    const named = [...this.calls.values()].reverse().filter((x) => !x.ended && !x.gated && String(x.name ?? x.title ?? '').includes(tool));
    const same = (x: Call) => JSON.stringify(x.rawInput ?? {}) === JSON.stringify(args ?? {});
    const c = named.find(same) ?? named[0];
    // The relay and the agent's updates come on two pipes: a call the agent has not reported yet is claimed when it is.
    if (!c) {
      this.relays.push({ tool, args: JSON.stringify(args ?? {}) });
      return [];
    }
    return this.claim(c);
  }

  /** A call that made a request to the core: its `call` goes out now, unless it went out already. */
  private claim(c: Call): AgentEvent[] {
    c.gated = true;
    if (c.reported) return [];
    c.reported = true;
    return [...this.flush(), { kind: 'call', ...callFields(c) }];
  }

  /** A call the agent reports after the relay saw it (`relays`): claimed, once. */
  private claimRelayed(c: Call): AgentEvent[] {
    if (c.gated || c.reported) return [];
    const i = this.relays.findIndex((r) => String(c.name ?? c.title ?? '').includes(r.tool) && (c.rawInput === undefined || JSON.stringify(c.rawInput) === r.args));
    if (i < 0) return [];
    this.relays.splice(i, 1);
    return this.claim(c);
  }

  /** An `fs` call: part of the agent's call on that path that has not ended, whose request it is then (its `call`
   *  goes out now); else a call of its own, with an id of the adapter's and no event. */
  fsCall(file: string): { call_id: string; events: AgentEvent[] } {
    const c = [...this.calls.values()].reverse().find((x) => !x.ended && (x.locations ?? []).some((l) => samePath(l.path, file)));
    if (!c) return { call_id: `fs-${++this.fsSeq}`, events: [] };
    c.gated = true;
    const events: AgentEvent[] = [];
    if (!c.reported) {
      c.reported = true;
      events.push({ kind: 'call', ...callFields(c) });
    }
    return { call_id: c.id, events };
  }

  /** One `session/update` as v2 events. `config_option_update` and `usage_update`'s model are main.ts's (they need
   *  the entry's mapping); this gives the rest. */
  update(u: SessionUpdate): AgentEvent[] {
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': {
        if (u.content.type !== 'text') return [];
        const out = this.endThought();
        const id = u.messageId ?? this.text?.id ?? `m${++this.seq}`;
        if (this.text && this.text.id !== id) out.push(...this.endText());
        this.text ??= { id, parts: [] };
        this.text.parts.push(u.content.text);
        out.push({ kind: 'text_delta', message_id: id, text: u.content.text });
        return out;
      }
      case 'agent_thought_chunk': {
        if (u.content.type !== 'text') return [];
        const out = this.endText();
        (this.thought ??= []).push(u.content.text);
        return out;
      }
      case 'tool_call':
      case 'tool_call_update': {
        const out = this.flush();
        const c = this.merge(u);
        return [...out, ...this.claimRelayed(c), ...this.progress(c)];
      }
      case 'plan':
        return [...this.flush(), { kind: 'plan', entries: u.entries.map((e) => ({ text: e.content, status: PLAN_STATUS[e.status] ?? 'pending' })) }];
      case 'token_usage':
        this.tokenUsages++;
        return [{ kind: 'usage', response_id: `u${++this.responses}`, ...(u.model ? { model: u.model } : {}), tokens: tokensOf(u.usage, this.inputWithCache), final: true }];
      case 'usage_update': {
        const out: AgentEvent[] = [];
        if (u.size > 0) out.push({ kind: 'context', used: u.used, size: u.size, percent: Math.round((u.used / u.size) * 1000) / 10 });
        const tokens = u.cumulativeUsage ? tokensOf(u.cumulativeUsage, this.inputWithCache) : undefined;
        if (u.cost || tokens) out.push({ kind: 'usage_total', ...(tokens ? { tokens } : {}), ...(u.cost ? { cost: { amount: u.cost.amount, currency: u.cost.currency, estimate: true } } : {}) });
        return out;
      }
      case 'compaction_update':
        return [{ kind: 'compaction', phase: u.status === COMPACTION_START ? 'start' : 'end', reason: COMPACTION_REASON }];
      case 'notice':
        return [{ kind: 'notice', text: u.description ? `${u.title}: ${u.description}` : u.title }];
      default:
        return [];
    }
  }

  /** A response id for a usage the adapter reports itself (a prompt's own total). */
  responseId(): string {
    return `u${++this.responses}`;
  }
}

// ----------------------------------------------------------------------------- permissions, turns

/** The core's verdict as ACP's answer (D7): an allow takes the agent's `allow_once`, a denial its `reject_once`; an
 *  allow the agent offers no one-call option for is declined (`reject_once`), and with neither the request is
 *  answered cancelled. `declined`: the adapter refused an allow itself. */
export function permissionAnswer(options: readonly PermissionOption[], verdict: unknown): { response: RequestPermissionResponse; declined: boolean } {
  const pick = (kind: string) => options.find((o) => o.kind === kind);
  const once = verdict === 'allow' ? pick(ALLOW_ONCE) : undefined;
  const o = once ?? pick(REJECT_ONCE);
  return { response: o ? { outcome: { outcome: 'selected', optionId: o.optionId } } : { outcome: { outcome: 'cancelled' } }, declined: verdict === 'allow' && !once };
}

/** A turn's reason from ACP's stop reason (§5.3). */
export function turnReason(stopReason: string): TurnReason {
  return STOP_REASONS[stopReason] ?? 'other';
}

/** The message that continues a turn the agent ended at the core's refusals: a line the adapter writes, then each
 *  refused call and the core's words (§3.4: a composed message starts with a line of ours). */
export function denialText(denials: readonly { tool: string; message: string }[]): string {
  return [DENIED_HEAD, ...denials.map((d) => `- ${d.tool}: ${d.message}`), DENIED_TAIL].join('\n');
}

/** `fs/read_text_file`'s `line` (1-based) and `limit` (lines) applied to a file's text. */
export function sliceLines(text: string, line?: number | null, limit?: number | null): string {
  if (!line && !limit) return text;
  const start = Math.max(0, (line ?? 1) - 1);
  const lines = text.split('\n');
  return lines.slice(start, limit ? start + limit : undefined).join('\n');
}

// ----------------------------------------------------------------------------- forms and questions

type Choice = { label: string; value: string; description: string };
/** One field of a form the card shows: its key, whether it takes several values, its choices. */
export type FormField = { key: string; multi: boolean; choices: Choice[] };

/** A form's field as a choice the card can show: a string with `enum` or `oneOf`, or an array whose items have
 *  `enum` or `anyOf`; anything else (free text, a number, a yes/no) the card has no form for (null). */
function fieldOf(key: string, p: ElicitationPropertySchema): FormField | null {
  const s = p as { type: string; enum?: string[] | null; oneOf?: { const: string; title: string; description?: string | null }[] | null; items?: { enum?: string[]; anyOf?: { const: string; title: string; description?: string | null }[] } };
  const list = (e: string[] | null | undefined, titled: { const: string; title: string; description?: string | null }[] | null | undefined): Choice[] | null =>
    titled?.length ? titled.map((o) => ({ label: o.title, value: o.const, description: o.description ?? '' })) : e?.length ? e.map((v) => ({ label: v, value: v, description: '' })) : null;
  if (s.type === 'string') {
    const choices = list(s.enum, s.oneOf);
    return choices && { key, multi: false, choices };
  }
  if (s.type === 'array') {
    const choices = list(s.items?.enum, s.items?.anyOf);
    return choices && { key, multi: true, choices };
  }
  return null;
}

/** A form (`elicitation/create`, form mode) as the card's questions (§3.6, §5.3): each field of choices is a question
 *  whose id is its key. A form the card cannot show is null, and declined: a required field it has no form for, or
 *  more questions or choices than the card holds. An optional field it cannot show is left out. */
export function formQuestions(message: string, schema: ElicitationSchema): { questions: QuestionView[]; fields: FormField[] } | null {
  const required = new Set(schema.required ?? []);
  const fields: FormField[] = [];
  const questions: QuestionView[] = [];
  for (const [key, p] of Object.entries(schema.properties ?? {})) {
    const f = fieldOf(key, p);
    if (!f) {
      if (required.has(key)) return null;
      continue;
    }
    if (f.choices.length < CARD.optionsMin || f.choices.length > CARD.optionsMax) return null;
    const meta = p as { title?: string | null; description?: string | null };
    fields.push(f);
    questions.push({
      id: key, question: meta.description ?? meta.title ?? message, header: meta.title ?? key, multi: f.multi,
      options: f.choices.map((c) => ({ label: c.label, description: c.description })),
    });
  }
  return questions.length < CARD.questionsMin || questions.length > CARD.questionsMax ? null : { questions, fields };
}

/** The core's answer as the form's content (§3.6: "an ACP elicitation `accept` with content"): each field the values
 *  of the labels chosen. The user's own words have no field in a form of choices; a required field left without a
 *  choice declines the form. */
export function formContent(fields: readonly FormField[], required: readonly string[], answer: Answer): Record<string, string | string[]> | null {
  const content: Record<string, string | string[]> = {};
  for (const f of fields) {
    const a = answer.answers.find((x) => x.id === f.key);
    const values = (a?.labels ?? []).map((l) => f.choices.find((c) => c.label === l)?.value).filter((v): v is string => v !== undefined);
    if (values.length) content[f.key] = f.multi ? values : values[0];
    else if (required.includes(f.key)) return null;
  }
  return content;
}

/** One question of the question tool's input as the core checked it at the gate (§1.4): AskUserQuestion's shape, with
 *  an optional id of the model's. */
export type ToolQuestion = { id?: unknown; question: string; header: string; multiSelect: boolean; options: { label: string; description: string; preview?: string }[] };

/** The tool's questions as the card shows them: the model's own id where it gave one, else the position (F31). */
export function questionViews(questions: readonly ToolQuestion[]): QuestionView[] {
  return questions.map((q, i) => ({
    id: typeof q.id === 'string' && q.id ? q.id : String(i), question: q.question, header: q.header, multi: q.multiSelect,
    options: q.options.map((o) => ({ label: o.label, description: o.description, ...(o.preview !== undefined ? { preview: o.preview } : {}) })),
  }));
}

/** The user's answers as the tool's text: each answered question with its labels and the user's own words, then its
 *  notes. */
export function answerText(questions: readonly QuestionView[], answer: Answer): string {
  const said = questions.flatMap((q) => {
    const a = answer.answers.find((x) => x.id === q.id);
    if (!a) return [];
    const words = [...a.labels, ...(a.other ? [a.other] : [])].join(ANSWER_JOIN);
    return [`"${q.question}"="${words}"${a.notes ? ` (notes: ${a.notes})` : ''}`];
  });
  return ANSWER_INTRO + said.join(ANSWER_JOIN) + ANSWER_END;
}

/** The core's reply to the question tool's `question` as the tool's result: the answers; or its words when nobody may
 *  answer (`declined`); or NOT_ASKED when it asked no one (a core that does not serve questions, §3.2). */
export function questionResult(questions: readonly QuestionView[], reply: Record<string, unknown>): { ok: boolean; text: string } {
  if (reply.answer) return { ok: true, text: answerText(questions, reply.answer as Answer) };
  return { ok: false, text: typeof reply.declined === 'string' ? reply.declined : NOT_ASKED };
}
