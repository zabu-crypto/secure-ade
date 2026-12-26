// The entry's data for one ACP agent, as the ACP adapter reads it (docs/runtime-spec.md §4.4, §5.3): the session's
// config options mapped to the core's model and controls, and the configuration the adapter injects into the agent
// (the entry's `config` recipe: the rule that makes it ask, the gateway, the switches for the core's restrictions,
// the relay, the system text). The core relays the entry's `models`, `controls` and `config` sections verbatim in
// `init.runtime.mapping`; nothing here names an agent. Pure: the tests read every function.

import type { SessionConfigOption } from '@agentclientprotocol/sdk/unstable';
import type { Effort, Init } from '../shared/protocol.ts';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
export type Mode = Init['auth']['mode'];

/** An option of the session, found by its id or its category (W19). */
export type OptionRef = { id?: string; category?: string };
export type ModelsMapping = {
  /** Gateway mode: the option, and its value for the core's model (`{model}` filled). */
  gateway?: { option: OptionRef; value: string };
  /** Own login: the option; its values are the models, as the doctor's probe listed them. */
  own_login?: { source?: string; option: OptionRef };
};
/** `start_only`: the agent applies the option only before its first prompt (OpenCode's effort, seen on 2.6.7: a later
 *  value is taken by the option and never reaches a request), so the adapter sets it at the start and refuses a later
 *  change. */
export type ControlsMapping = {
  /** The core's effort levels as the option's values; `default` is the value for the model's own default. */
  effort?: { option: OptionRef; values: Record<string, string>; start_only?: boolean };
  thinking?: { option: OptionRef; adaptive: string; off: string; start_only?: boolean };
  fast?: { option: OptionRef; on: string; off: string; start_only?: boolean };
};
/** What one auth mode adds: the agent's environment, its configuration, and the variable that carries the task's
 *  token in gateway mode (the configuration names it, never the token). */
export type ModeRecipe = { env?: Record<string, string>; config?: Json; key_env?: string };
/** How the adapter configures the agent (the entry's `config` section). Every part is optional: an agent that takes
 *  no injected configuration has none, and then only ACP itself configures it. */
export type Recipe = {
  /** The variable that carries the injected configuration, as JSON. */
  env?: string;
  /** For every session. */
  base?: Json;
  /** What makes the agent ask the most (§5.3 `ask_all`), merged after `base`. */
  ask_all?: Json;
  /** What gives the agent the core's system text from a file (`{system_file}`): the system text is then native. */
  system?: Json;
  /** What names the relay as the agent's MCP server (`{relay_argv}`, `{relay_env}`); without it the relay goes in
   *  `session/new`'s `mcpServers`. */
  relay?: Json;
  modes?: Partial<Record<Mode, ModeRecipe>>;
  /** Per class: what switches it off (`gate.switch_off`), and what has the agent refuse it (`gate.contain`). */
  off?: Record<string, Json>;
  contain?: Record<string, Json>;
  /** How the agent counts input tokens: with the cache in them (ACP's token-usage RFD) or without. */
  usage?: { input?: 'with_cache' | 'without_cache' };
};
export type Mapping = { models?: ModelsMapping; controls?: ControlsMapping; config?: Recipe };

/** The core's effort levels, lowest first (§3.4). */
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
/** The key of `controls.effort.values` for the model's own default (the core's effort `null`). */
export const DEFAULT_EFFORT = 'default';
/** The placeholders of a recipe (the adapter fills them from `init`; the core does not touch the `config` section):
 *  inside a string, or a whole string that becomes another JSON value. Any other `{…}` is left as written (an
 *  agent's own syntax, such as OpenCode's `{env:NAME}`). */
export const PLACEHOLDERS = ['gateway', 'model', 'small_model', 'state_dir', 'system_file', 'relay_argv', 'relay_env'] as const;
export type Vars = Partial<Record<(typeof PLACEHOLDERS)[number], Json>>;

// ----------------------------------------------------------------------------- config options

/** The option `ref` names: by id when it gives one, else by category. */
export function findOption(options: readonly SessionConfigOption[] | null | undefined, ref: OptionRef | undefined): SessionConfigOption | undefined {
  if (!ref || !options) return undefined;
  return options.find((o) => (ref.id !== undefined ? o.id === ref.id : o.category === ref.category));
}

/** The values a select option offers, its groups flattened; a boolean option offers none. */
export function optionValues(o: SessionConfigOption | undefined): { value: string; name: string }[] {
  if (!o || o.type !== 'select') return [];
  return o.options.flatMap((x) => ('group' in x ? x.options : [x])).map((x) => ({ value: x.value, name: x.name }));
}

/** The option's value for the core's model: gateway mode fills the entry's template, own login takes the model as
 *  the probe listed it (its value). */
export function modelValue(m: ModelsMapping | undefined, mode: Mode, id: string): string | undefined {
  if (mode === 'gateway') return m?.gateway ? fill(m.gateway.value, { model: id }) as string : undefined;
  return m?.own_login ? id : undefined;
}

/** The core's model for an option value: the inverse of `modelValue` (gateway mode: the part `{model}` stood for). */
export function modelOf(m: ModelsMapping | undefined, mode: Mode, value: string): string {
  const t = mode === 'gateway' ? m?.gateway?.value : undefined;
  if (!t) return value;
  const [head, tail] = t.split('{model}');
  return tail !== undefined && value.startsWith(head) && value.endsWith(tail) && value.length >= head.length + tail.length
    ? value.slice(head.length, value.length - tail.length)
    : value;
}

/** The model option of the session in this mode. */
export function modelOption(m: Mapping, mode: Mode, options: readonly SessionConfigOption[] | null | undefined): SessionConfigOption | undefined {
  return findOption(options, mode === 'gateway' ? m.models?.gateway?.option : m.models?.own_login?.option);
}

/** An effort level's value (`null`: the model's default, when the entry maps one). */
export function effortValue(c: ControlsMapping | undefined, effort: Effort | null): string | undefined {
  return c?.effort?.values[effort ?? DEFAULT_EFFORT];
}

/** The core's levels the session offers: those whose mapped value is among the option's values (§4.4: a level
 *  with no mapped value, or one the option does not offer, is not offered). */
export function effortLevels(c: ControlsMapping | undefined, options: readonly SessionConfigOption[] | null | undefined): Effort[] {
  const offered = new Set(optionValues(findOption(options, c?.effort?.option)).map((v) => v.value));
  return EFFORTS.filter((l) => {
    const v = c?.effort?.values[l];
    return v !== undefined && offered.has(v);
  });
}

/** One `session/set_config_option` the adapter sends. */
export type Setting = { control: 'model' | 'effort' | 'thinking' | 'fast'; configId: string; value: string };

/** The setting of a control, by the entry's mapping: none when the session has no such option, or the option does
 *  not offer the value. */
export function controlSetting(m: Mapping, options: readonly SessionConfigOption[] | null | undefined, control: 'effort' | 'thinking' | 'fast', want: { effort?: Effort | null; thinking?: 'adaptive' | 'off'; fast?: boolean }): Setting | undefined {
  const c = m.controls;
  const pick = (ref: OptionRef | undefined, value: string | undefined): Setting | undefined => {
    const o = findOption(options, ref);
    return o && value !== undefined && optionValues(o).some((v) => v.value === value) ? { control, configId: o.id, value } : undefined;
  };
  switch (control) {
    case 'effort':
      return pick(c?.effort?.option, effortValue(c, want.effort ?? null));
    case 'thinking':
      return c?.thinking && pick(c.thinking.option, want.thinking === 'off' ? c.thinking.off : c.thinking.adaptive);
    case 'fast':
      return c?.fast && pick(c.fast.option, want.fast ? c.fast.on : c.fast.off);
  }
}

/** What a session's options say about the model the task asked for: `ok` when the option holds it or offers it
 *  (`set` is the setting that selects it), `rejected` when the option does not offer it, `unchecked` when the
 *  session has no model option (the injected configuration chose it, or the agent's own default stands). */
export function modelChoice(m: Mapping, mode: Mode, options: readonly SessionConfigOption[] | null | undefined, id: string): { applied: 'ok' | 'rejected' | 'unchecked'; set?: Setting } {
  const o = modelOption(m, mode, options);
  const value = modelValue(m.models, mode, id);
  if (!o || value === undefined) return { applied: 'unchecked' };
  if (o.currentValue === value) return { applied: 'ok' };
  return optionValues(o).some((v) => v.value === value) ? { applied: 'ok', set: { control: 'model', configId: o.id, value } } : { applied: 'rejected' };
}

/** The models a session offers, as `ready.models` lists them (§3.7): gateway mode, the task's own model (the core
 *  chose it) with the levels the session offers; own login, the values of the model option, named as the agent
 *  names them, the one it holds first (the user's own default: the core takes the first when nothing names one). */
export function sessionModels(m: Mapping, init: Init, options: readonly SessionConfigOption[] | null | undefined): { id: string; name?: string; efforts?: Effort[] }[] {
  const levels = effortLevels(m.controls, options);
  if (init.auth.mode === 'gateway') return init.model.id ? [{ id: init.model.id, efforts: levels.filter((l) => init.model.efforts.includes(l)) }] : [];
  const o = modelOption(m, 'own_login', options);
  const held = o?.type === 'select' ? o.currentValue : undefined;
  const values = optionValues(o);
  return [...values.filter((v) => v.value === held), ...values.filter((v) => v.value !== held)].map((v) => ({ id: v.value, ...(v.name && v.name !== v.value ? { name: v.name } : {}), efforts: levels }));
}

// ----------------------------------------------------------------------------- the injected configuration

const isObject = (v: Json | undefined): v is JsonObject => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `v` with the recipe's placeholders filled (PLACEHOLDERS): a string that is one placeholder becomes its value
 *  (an array or an object for `{relay_argv}`, `{relay_env}`), and placeholders inside strings, keys too, become their
 *  text. Placeholders `vars` does not give stay as written. */
export function fill(v: Json, vars: Vars): Json {
  if (typeof v === 'string') {
    const whole = /^\{([a-z_]+)\}$/.exec(v)?.[1] as keyof Vars | undefined;
    if (whole && vars[whole] !== undefined) return vars[whole] as Json;
    return v.replace(/\{([a-z_]+)\}/g, (all, name: keyof Vars) => (vars[name] === undefined ? all : String(vars[name])));
  }
  if (Array.isArray(v)) return v.map((x) => fill(x, vars));
  if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [fill(k, vars) as string, fill(x, vars)]));
  return v;
}

/** `b` merged into `a`: objects key by key, arrays one after the other (an agent whose rules are ordered, last match
 *  winning, gets the later fragment's rules last), anything else replaced. */
export function merge(a: Json | undefined, b: Json): Json {
  if (isObject(a) && isObject(b)) {
    const out: JsonObject = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = merge(out[k], v);
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
  return b;
}

/** The core's restrictions (§2.3) as the recipe applies them: a class to switch off or to contain gets its fragment
 *  and its level; a class the recipe has no fragment for cannot be applied (`host.restriction_failed`). An agent's
 *  rule that refuses a tool may also take it off the model's list: the recipe's `off` says so, `contain` that the
 *  agent refuses the calls it still makes. */
export function restrictionPlan(recipe: Recipe | undefined, r: Init['restrictions']): { fragments: Json[]; levels: Record<string, 'off' | 'contained'>; failed: string[] } {
  const fragments: Json[] = [];
  const levels: Record<string, 'off' | 'contained'> = {};
  const failed: string[] = [];
  for (const [list, by, level] of [[r.off, recipe?.off, 'off'], [r.contain, recipe?.contain, 'contained']] as const) {
    for (const c of list) {
      const f = by?.[c];
      if (f === undefined) failed.push(c);
      else {
        fragments.push(f);
        levels[c] = level;
      }
    }
  }
  return { fragments, levels, failed };
}

/** The relay as the agent starts it: its program, arguments and environment (§5.3 "The relay"). */
export type Relay = { name: string; command: string; args: string[]; env: Record<string, string> };

/** The placeholders' values for one session. `system_file` and the relay only when the recipe takes them. */
export function recipeVars(init: Init, files: { system_file?: string; relay?: Relay }): Vars {
  return {
    ...(init.auth.mode === 'gateway' ? { gateway: init.auth.base_url } : {}),
    model: init.model.id,
    small_model: init.model.secondary ?? init.model.id,
    state_dir: init.runtime.state_dir,
    ...(files.system_file ? { system_file: files.system_file } : {}),
    ...(files.relay ? { relay_argv: [files.relay.command, ...files.relay.args], relay_env: files.relay.env } : {}),
  };
}

/** The configuration the adapter injects, in the order a later fragment wins: the base, the rule that asks, the
 *  system text, the relay, the auth mode's part, then the restrictions' refusals (so a refusal comes after the rule
 *  that asks). And the agent's environment: the mode's variables, the token's variable (gateway mode), and the
 *  configuration's variable. A recipe without `env` injects no configuration. */
export function injected(init: Init, recipe: Recipe | undefined, files: { system_file?: string; relay?: Relay }, restrictions: Json[]): { config: Json | null; env: Record<string, string> } {
  const mode = recipe?.modes?.[init.auth.mode];
  const vars = recipeVars(init, files);
  const parts = [recipe?.base, recipe?.ask_all, files.system_file ? recipe?.system : undefined, files.relay ? recipe?.relay : undefined, mode?.config, ...restrictions];
  const config = parts.reduce<Json | undefined>((acc, p) => (p === undefined ? acc : merge(acc, fill(p, vars))), undefined) ?? null;
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(mode?.env ?? {})) env[k] = fill(v, vars) as string;
  if (init.auth.mode === 'gateway' && mode?.key_env) env[mode.key_env] = init.auth.token;
  if (recipe?.env && config !== null) env[recipe.env] = JSON.stringify(config);
  return { config, env };
}
