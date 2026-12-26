// Host protocol v2: the contract between the Secure ADE core and an agent adapter, as TypeScript types.
// The public document is docs/host-protocol-v2.md and the JSON Schema crates/ade-core/protocol/host-v2.schema.json;
// tests/adapter-framing.test.mjs holds both sides' messages to the schema. Adapters import this file by its relative
// path; nothing is published. No imports: tests load it directly.

/** The protocol this file describes (docs/host-protocol-v2.md "Versioning"). */
export const PROTOCOL = { major: 2, minor: 0 } as const;

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** A sub-agent's or workflow agent's event or call; absent for the main agent. */
export type AgentRef = { id: string; kind?: string };

// ----------------------------------------------------------------------------- core -> adapter

export type AppTool = {
  id: string;
  /** Model text. */
  description: string;
  /** JSON Schema subset: type, properties, required, enum, minLength, maxLength, minimum, maximum, minItems,
   *  maxItems, items, description. */
  input_schema: JsonSchema;
  read_only: boolean;
  /** May run minutes (run_check): the adapter sets no time limit below the core's own. */
  slow: boolean;
  /** A stage's submit tool. */
  ends_stage: boolean;
};

export type JsonSchema = {
  type?: 'object' | 'string' | 'integer' | 'number' | 'boolean' | 'array';
  properties?: Record<string, JsonSchema>;
  required?: string[];
  enum?: string[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  items?: JsonSchema;
  description?: string;
};

export type GatewayAuth = { mode: 'gateway'; base_url: string; token: string; format: string; provider: { id: string; name: string; third_party: boolean } };
export type OwnLoginAuth = { mode: 'own_login'; provider?: string };

export type Init = {
  type: 'init';
  protocol: { major: number; minor: number };
  mode: 'task' | 'probe';
  task: {
    id: string;
    project?: string;
    role?: { id: string; name: string };
    stage?: { run: string; attempt: number; kind: string; round: number; max_rounds: number; inputs: number };
  };
  runtime: {
    id: string;
    exe: string;
    version: string;
    runner?: string;
    launch: { args: string[]; env: Record<string, string> };
    /** An acp entry's `models`, `controls` and `config` sections (§4.4): how its options carry the core's model and controls,
     *  and the configuration the adapter injects per auth mode. */
    mapping?: { models?: object; controls?: object; config?: object };
    isolation: { loads: string[] };
    state_dir: string;
  };
  cwd: string;
  auth: GatewayAuth | OwnLoginAuth;
  restrictions: { off: string[]; contain: string[] };
  proxy: { url: string; no_proxy: string[] };
  model: { id: string; secondary?: string; context_window?: number; reasoning: boolean; efforts: Effort[]; fast: boolean };
  prompt: { id: string; text: string };
  /** Model text, rendered by the core. */
  system_append: string;
  app_tools: AppTool[];
  controls: {
    effort: Effort | null;
    max_effort: Effort | null;
    thinking: 'adaptive' | 'off';
    fast: boolean;
    workflows: { on: boolean; max_agents: number };
    background: boolean;
  };
  limits: { max_turns: number | null; max_spend_usd: number | null };
  web: boolean;
  /** For the runtime process and every process it starts. */
  env: Record<string, string>;
  settle?: { timeout_s: number };
  line_max: number;
};

export type UserMessage = { type: 'user_message'; id: string; text: string; mode: 'queue' | 'steer' };

export type CommandOp = 'set_model' | 'set_effort' | 'set_thinking' | 'set_fast' | 'set_workflows' | 'interrupt' | 'stop_background' | 'context' | 'compact';

export type Command = {
  type: 'command';
  id: string;
  op: CommandOp;
  model?: string;
  effort?: Effort | null;
  thinking?: 'adaptive' | 'off';
  fast?: boolean;
  workflows?: { on: boolean; stop: string[] };
  background_id?: string;
  instructions?: string;
};

export type Stop = { type: 'stop' };

/** The core's answer to an adapter request. */
export type Reply = { type: 'reply'; id: string; error?: { code: string } } & Record<string, unknown>;

export type CoreMessage = Init | UserMessage | Command | Stop | Reply;

// ----------------------------------------------------------------------------- adapter -> core

export type Tokens = { input: number; output: number; cache_read?: number; cache_write?: number; cache_write_1h?: number; reasoning?: number };
export type Cost = { amount: number; currency: string; estimate: boolean };

export type TurnReason = 'completed' | 'interrupted' | 'limit_turns' | 'limit_budget' | 'limit_tokens' | 'limit_context' | 'quota' | 'auth' | 'refused' | 'error' | 'other';
export type BackgroundType = 'agent' | 'workflow' | 'command' | 'monitor' | 'other';

export type AgentEvent =
  | { kind: 'session'; session_id?: string; model: string; tools: string[]; cwd?: string; version?: string }
  | { kind: 'text'; message_id?: string; text: string; agent?: AgentRef }
  | { kind: 'text_delta'; message_id: string; text: string; agent?: AgentRef }
  | { kind: 'thinking'; text: string; redacted?: boolean }
  | { kind: 'thinking_tokens'; tokens: number }
  | { kind: 'call' | 'call_observed'; call_id: string; tool: string; input: unknown; hints?: object; agent?: AgentRef }
  | { kind: 'result'; call_id: string; is_error: boolean; preview: string }
  | { kind: 'usage'; response_id: string; model?: string; agent?: AgentRef; tokens: Tokens; cost?: Cost; final: boolean; fast?: boolean }
  | { kind: 'usage_total'; tokens?: Tokens; cost?: Cost; by_model?: Record<string, Tokens> }
  | { kind: 'quota'; windows: { id: string; status?: string; used_percent?: number; resets_at?: string }[]; plan?: string }
  | { kind: 'context'; used: number; size: number; percent?: number; compact_at?: number; model?: string }
  | { kind: 'compaction'; phase: 'start' | 'end'; reason: 'auto' | 'manual' | 'overflow'; tokens_before?: number; tokens_after?: number }
  | { kind: 'plan'; entries: { text: string; status: 'pending' | 'in_progress' | 'done' }[] }
  | {
    kind: 'background'; id: string; state: 'started' | 'progress' | 'ended'; type?: BackgroundType; label?: string; workflow?: string; agent_kind?: string;
    call_id?: string; background?: boolean; status?: 'completed' | 'failed' | 'stopped'; summary?: string; last_tool?: string; tokens?: number;
    tool_uses?: number; duration_ms?: number; agents?: { id: string; label: string; state: string }[];
  }
  | { kind: 'background_live'; ids: string[] }
  | { kind: 'model'; model: string }
  | { kind: 'mode'; name: 'fast'; state: 'on' | 'cooldown' | 'off' }
  | { kind: 'retry'; attempt: number; max: number; status?: number; delay_ms?: number; resets_at?: string }
  | { kind: 'notice'; text: string }
  | { kind: 'error'; code: string; message?: string }
  | {
    kind: 'turn_end'; reason: TurnReason; is_error: boolean; model_turns?: number; duration_ms?: number; text?: string; errors?: string[];
    /** Background work of the session still running when the turn ended. */
    background_live: number; totals?: { tokens?: Tokens; cost?: Cost }; resets_at?: string; detail?: string;
  };

export type ToolCallRequest = {
  kind: 'tool_call'; call_id: string; tool: string; input: unknown; hints?: object;
  channel?: 'tool' | 'fs/read_text_file' | 'fs/write_text_file';
  phase: 'pre' | 'ask'; can_wait: boolean; agent?: AgentRef; cwd?: string;
  runtime_doubt?: { path?: string; reason?: string };
};
export type AppToolRequest = { kind: 'app_tool'; call_id?: string; tool_id: string; input: unknown };
export type QuestionView = { id: string; question: string; header: string; multi: boolean; options: { label: string; description: string; preview?: string }[] };
export type QuestionRequest = { kind: 'question'; source: 'tool' | 'elicitation'; questions: QuestionView[] };
export type SettleRequest = { kind: 'settle'; message_id?: string; continued: boolean; last_text?: string; background: { type: string; status: string }[]; context_window?: number; model?: string; effort?: Effort };
export type BatchRequest = { kind: 'batch'; calls: { call_id: string; class: string; path?: string; input_sha256: string; result_sha256: string; error: boolean }[] };
export type CompactedRequest = { kind: 'compacted'; tokens_before?: number; tokens_after?: number };
export type AdapterRequest = ToolCallRequest | AppToolRequest | QuestionRequest | SettleRequest | BatchRequest | CompactedRequest;

/** A user's answers: one entry per answered question, keyed by the question's id (the runtime's own, else its
 *  position); labels in the options' order. */
export type Answer = { answers: { id: string; labels: string[]; other?: string; notes?: string }[] };

/** The core's reply to a `tool_call`. `action`: how the core classed the call (from MR.4; adapters do not rely on it). */
export type ToolCallReply = { verdict: 'allow' | 'deny' | 'defer'; message?: string; answer?: Answer; action?: { class: string; target: string; map: string } };
export type AppToolReply = { ok: boolean; text: string };

export type CheckRow = { id: string; state: 'pass' | 'warn' | 'fail'; label: string | { 'zh-CN': string; en: string }; evidence?: string; fix?: string };

export type Ready = {
  type: 'ready';
  protocol: { major: number; minor: number };
  runtime: { id: string; version: string; session_id?: string; raw_caps?: string[] };
  caps: object;
  models?: { id: string; name?: string; efforts?: Effort[]; thinking_off?: boolean; fast?: boolean; context_window?: number }[];
  account?: { signed_in: boolean; kind?: 'subscription' | 'api_key' | 'oauth' | 'unknown'; label?: string };
  applied?: { controls: 'ok' | 'rejected' | 'unchecked' };
  checks?: CheckRow[];
  isolation?: { loads: string[] };
};

/** The adapter's answer to a command. interrupt's data: { queued?, running? }; context's: the context event's fields. */
export type CommandReply = { type: 'reply'; id: string; ok: boolean; data?: object; error?: string };

export type Fatal = { type: 'fatal'; code: string; message?: string };

export type AdapterMessage =
  | Ready
  | { type: 'event'; event: AgentEvent }
  | ({ type: 'request'; id: string } & AdapterRequest)
  | { type: 'cancel'; id: string }
  | CommandReply
  | Fatal;

/** The adapters' own codes (docs/host-protocol-v2.md "Codes"; crates/ade-core/messages.json `host`). */
export const HOST = {
  protocolMajor: 'host.protocol_major',
  runtimeFailed: 'host.runtime_failed',
  runtimeError: 'host.runtime_error',
  restrictionFailed: 'host.restriction_failed',
  settingsRejected: 'host.settings_rejected',
  badConfig: 'host.bad_config',
  apiError: 'host.api_error',
} as const;

/** The error of an unknown request kind, and the reply error of an unknown command op (§3.2). */
export const REQUEST_UNKNOWN = 'request.unknown';
export const COMMAND_UNKNOWN = 'command.unknown';
