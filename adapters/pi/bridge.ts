// Secure ADE's bridge extension for pi (docs/runtime-spec.md §5.2): the one extension pi loads in a task (`-ne -e
// bridge.ts`). It runs inside pi's own process, on pi's Node, loaded by pi; the adapter (main.ts) is the other end of
// every question it asks. Its whole surface is a handful of extension calls that are the same in pi 1.1.0 to 1.11.0
// (W14): registerProvider, registerTool, on("tool_call"), on("agent_before_settle"), on("cache_warming_decision") and
// ctx.ui.input.
//
// What it does, from the settings the adapter wrote for this task (a file named by ADE_PI_BRIDGE, read once and
// deleted, so the task's token is never in pi's argv):
//   - gateway mode: registers the core's gateway as pi's provider, with the task's model (main.ts builds the entry);
//     in own-login mode it registers nothing, and pi uses the user's own providers;
//   - every app tool of the core: a pi tool `ade_<id>` whose call asks the adapter (dialog `ade/app@2`) and returns the
//     core's text; the question tool (`ade_ask_user`) asks the question dialog (`ade/question@2`) instead, whose answer
//     comes back as text the same way (§3.6: "a text block for an app tool");
//   - every tool call, before it runs: asks the adapter (dialog `ade/gate@2`), which asks the core (`tool_call`, phase
//     "pre"); anything but the core's allow blocks the call, with the core's words as the reason (W11, E4);
//   - when the core decides turn ends (init.settle): asks the adapter at a completed run's end (dialog `ade/settle@2`)
//     and, when the core wants more, adds its message and continues (W12, E8);
//   - stops prompt-cache warming, so pi spends nothing outside a prompt ([O:pi] §8).
// The dialogs are RPC's own extension-UI channel (W13): pi writes an `extension_ui_request` and waits for the
// adapter's `extension_ui_response`. A dialog pi gives up on (an abort) resolves to undefined here and pi tells the
// adapter nothing (E4), so the adapter withdraws its request itself.
//
// Only erasable TypeScript: pi loads this file with its own TypeScript loader, and main.ts imports its names on Node.

import fs from 'node:fs';

/** The titles of the bridge's dialogs: main.ts answers these and cancels any other. The payload is JSON in the
 *  dialog's placeholder; the answer is JSON in its value. */
export const DIALOG = { gate: 'ade/gate@2', app: 'ade/app@2', question: 'ade/question@2', settle: 'ade/settle@2' } as const;
/** The variable that names the bridge's settings file. */
export const SETTINGS_ENV = 'ADE_PI_BRIDGE';
/** The app tools' names in pi: `ade_<id>` (the capability `app_tools.name`, §2.1). */
export const TOOL_PREFIX = 'ade_';
/** The app tool that asks the user (§1.1 `ask_user`, pi's questions are `app_tool`, §2.1): its calls ask the question
 *  dialog, every other app tool's the app dialog. */
export const ASK_USER = 'ask_user';
/** The custom message a settle continue adds to the session (its content is the core's message, model text). */
export const SETTLE_TYPE = 'ade.settle';
/** The only run outcome the bridge asks the core about at a run's end: a completed one, as Claude Code's Stop hook
 *  fires (H3). An aborted run continues nothing (W12), and an errored one is no turn the core decides: v2's `settle`
 *  carries no outcome, so the entry declares `settle.fires_on: ["completed"]`. */
export const SETTLE_ON = 'completed';
/** Model text when a dialog ended without an answer: pi gave it up (an abort), so nothing reads it but the record. */
export const NO_ANSWER = 'Blocked: Secure ADE gave no answer.';

/** What main.ts writes for the bridge (main.ts `bridgeSettings`). */
export type BridgeSettings = {
  /** Gateway mode: the provider to register, as pi's registerProvider takes it. */
  provider: { name: string; config: object } | null;
  app_tools: { id: string; description: string; input_schema: object }[];
  /** Whether the core decides turn ends (init.settle). */
  settle: boolean;
};

/** The core's answers, as main.ts passes them on (the v2 reply's fields; a question's answer as the tool's text). */
type GateAnswer = { verdict?: string; message?: string };
type AppAnswer = { ok?: boolean; text?: string };
type SettleAnswer = { continue?: boolean; message?: string };

// The parts of pi's extension API the bridge uses (pi-coding-agent's ExtensionAPI, 1.1.0 to 1.11.0).
type Ui = { input(title: string, placeholder?: string, opts?: { signal?: AbortSignal }): Promise<string | undefined> };
type Ctx = { cwd: string; signal?: AbortSignal; ui: Ui };
type ToolResult = { content: { type: 'text'; text: string }[]; details: undefined; isError: boolean };
type ToolDefinition = {
  name: string;
  label: string;
  description: string;
  parameters: object;
  execute(toolCallId: string, params: unknown, signal: AbortSignal | undefined, onUpdate: unknown, ctx: Ctx): Promise<ToolResult>;
};
type ToolCallEvent = { toolName: string; toolCallId: string; input: unknown };
type SettleEvent = { entries: unknown[]; outcome: string };
export type PiApi = {
  registerProvider(name: string, config: object): void;
  registerTool(tool: ToolDefinition): void;
  on(event: 'tool_call', handler: (e: ToolCallEvent, ctx: Ctx) => Promise<{ block: true; reason: string } | undefined>): void;
  on(event: 'agent_before_settle', handler: (e: SettleEvent, ctx: Ctx) => Promise<{ entries: unknown[]; continue: true } | undefined>): void;
  on(event: 'cache_warming_decision', handler: () => { action: 'stop' }): void;
};

/** A dialog's answer as JSON, or nothing when pi gave the dialog up. */
async function ask<T>(ctx: Ctx, title: string, payload: object, signal?: AbortSignal): Promise<T | undefined> {
  const raw = await ctx.ui.input(title, JSON.stringify(payload), { signal });
  return raw === undefined ? undefined : (JSON.parse(raw) as T);
}

export default function bridge(pi: PiApi): void {
  const file = process.env[SETTINGS_ENV] as string;
  const settings = JSON.parse(fs.readFileSync(file, 'utf8')) as BridgeSettings;
  fs.unlinkSync(file);

  if (settings.provider) pi.registerProvider(settings.provider.name, settings.provider.config);

  for (const t of settings.app_tools) {
    const title = t.id === ASK_USER ? DIALOG.question : DIALOG.app;
    pi.registerTool({
      name: TOOL_PREFIX + t.id,
      label: t.id,
      description: t.description,
      parameters: t.input_schema,
      async execute(toolCallId, params, signal, _onUpdate, ctx) {
        const r = await ask<AppAnswer>(ctx, title, { call_id: toolCallId, tool_id: t.id, input: params }, signal);
        return { content: [{ type: 'text', text: r?.text ?? NO_ANSWER }], details: undefined, isError: r?.ok !== true };
      },
    });
  }

  // No call here has a parent: pi gives one only to a call another tool made (a codemode script, W11), and a task's
  // tools never include codemode (main.ts `piTools`).
  pi.on('tool_call', async (event, ctx) => {
    const r = await ask<GateAnswer>(ctx, DIALOG.gate, { call_id: event.toolCallId, tool: event.toolName, input: event.input, cwd: ctx.cwd }, ctx.signal);
    return r?.verdict === 'allow' ? undefined : { block: true, reason: r?.message ?? NO_ANSWER };
  });

  if (settings.settle) {
    // ctx.signal is undefined here (E8): the adapter answers this dialog itself when it interrupts the run.
    pi.on('agent_before_settle', async (event, ctx) => {
      if (event.outcome !== SETTLE_ON) return undefined;
      const r = await ask<SettleAnswer>(ctx, DIALOG.settle, { outcome: event.outcome });
      if (r?.continue !== true) return undefined;
      return { entries: [...event.entries, { type: 'custom_message', customType: SETTLE_TYPE, content: r.message ?? '', display: true }], continue: true };
    });
  }

  pi.on('cache_warming_decision', () => ({ action: 'stop' }));
}
