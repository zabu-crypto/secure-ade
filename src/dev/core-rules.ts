// The core's rules the mock answers by (src/dev/mock.ts, the galleries), written again from the core so that what the mock
// sends is what the core would: whether a runtime can run a stage or a read-only role's task (caps.rs `fit`), a range that
// says nothing (runtimes.rs `admits_every_version`), the install plan of a shipped entry (runtimes.rs `plan_method`), and
// what an own sign-in's model can be asked for (lib.rs `own_model_caps`). The window never applies them: it reads the
// core's answers (`RuntimeStatus.fit`, `CompatView.range`, `install_plan`, `model_caps`). Pure, so Node's tests hold each
// one to the core's cases (tests/runtimes.test.mjs).
import type { ActionClass, Coverage, InstallChange, InstallMethod, Msg, RuntimeCaps, RuntimeFit } from '../api';
import type { Effort, ModelCaps } from '../controls';
import { CLASSES, coverageCells, RESTRICTED } from '../runtimes.ts';

// ------------------------------------------------------------------------------------ fit (caps.rs `fit`, C2)

/** The levels of gate coverage a pipeline stage accepts for every class (pipeline.rs `STAGE_LEVELS`): the core decides
 *  every call, or the class cannot occur; `contained` does not stand for the core's decision there. */
export const STAGE_LEVELS: readonly Coverage[] = ['pre', 'off'];

/** One need of a task's gate: a class, and the levels that meet it (caps.rs `Need`, every one hard here). */
type Need = { cls: ActionClass; levels: readonly Coverage[] };

/** caps.rs `plan_for`, then `meets_needs`, for the needs `fit` asks: a need is met at its class's level, or where the adapter
 *  can switch the class off, or have the runtime refuse it (contain), and the need takes that level. (The classes the task
 *  allows no call of, which `plan_for` switches off first, change nothing here: off meets every need `fit` asks.) Then a
 *  stage needs the app's tools (`runtime.stage_needs_app_tools`, said first) and every need met (`runtime.stage_needs_full`),
 *  another task every need met (`runtime.coverage_short`, with the classes in the core's order). */
function refusal(c: RuntimeCaps, needs: readonly Need[], stage: boolean, runtime: string): Msg | null {
  const level = new Map(coverageCells(c).map((x) => [x.cls, x.level]));
  const can = (field: 'switch_off' | 'contain', cls: ActionClass) => !!c.gate?.[field]?.includes(cls);
  const met = (n: Need) => n.levels.includes(level.get(n.cls)!) || (can('switch_off', n.cls) && n.levels.includes('off')) || (can('contain', n.cls) && n.levels.includes('contained'));
  if (stage && (!c.app_tools?.via || c.app_tools.via === 'none')) return { code: 'runtime.stage_needs_app_tools', args: { runtime } };
  const hard = needs.filter((n) => !met(n)).map((n) => n.cls);
  if (!hard.length) return null;
  return stage ? { code: 'runtime.stage_needs_full', args: { runtime } } : { code: 'runtime.coverage_short', args: { runtime, classes: hard } };
}

/** Whether a runtime can run the two kinds of task whose needs do not hang on the request (caps.rs `fit`): a pipeline stage
 *  (every class at `STAGE_LEVELS`, and the app's tools) and a read-only role's task (`write` and `edit` gated, switched off
 *  or contained). Each is absent, or the refusal such a task gets at its start. */
export function fitOf(runtime: string, c: RuntimeCaps): RuntimeFit {
  const stage = refusal(c, CLASSES.map((cls) => ({ cls, levels: STAGE_LEVELS })), true, runtime);
  const readOnly = refusal(c, (['write', 'edit'] as const).map((cls) => ({ cls, levels: RESTRICTED })), false, runtime);
  return { ...(stage ? { stage } : {}), ...(readOnly ? { read_only: readOnly } : {}) };
}

// -------------------------------------------------------------- a range that says nothing (runtimes.rs, core-4)

/** A range every version meets (`>=0.0.0`, the entries of agents the kit has not measured: Gemini CLI, Codex, Goose): the
 *  core sends none for it (runtimes.rs `admits_every_version`), so the Agents page never says "supports >=0.0.0". */
export const admitsEveryVersion = (range: string): boolean => range.split(',').every((c) => /^>=\s*0(?:\.0(?:\.0)?)?$/.test(c.trim()));

// ------------------------------------------------------------------- install plans (runtimes.rs `plan_method`)

/** An install method as a shipped entry writes it (§11.3, crates/ade-core/runtimes/*.json `agent.install`). */
export type EntryMethod = {
  id: string; shell?: 'powershell' | 'cmd'; command?: string; link?: string; source?: string; docs?: string; publisher?: string;
  changes?: string[]; needs?: string[]; auto_updates?: boolean; interactive?: boolean;
};
/** A method's label by its id (runtimes.rs `METHOD_LABELS`; another is labelled by its id), and a link's (`LINK_LABEL`). */
export const METHOD_LABELS: Readonly<Record<string, string>> = {
  native: 'install.method.powershell', installer: 'install.method.powershell', winget: 'install.method.winget', npm: 'install.method.npm',
};
export const LINK_LABEL = 'install.method.link';
/** A method's changes, written `folder:<path>` and `path_user` (runtimes.rs `CHANGE_FOLDER`, `CHANGE_PATH_USER`). */
const CHANGE_FOLDER = 'folder:', CHANGE_PATH_USER = 'path_user';
/** A need, written `<program>>=<min>`, or the program alone (no version: the ACP catalogue's npx and uvx agents). */
const NEED_SEP = '>=';

/** `%NAME%` filled from the system's variables (runtimes.rs `expand`); null when one is unset, which skips the method. */
function expand(s: string, vars: Readonly<Record<string, string>>): string | null {
  let unset = false;
  const out = s.replace(/%([A-Za-z0-9_()]+)%/g, (_, name: string) => vars[name] ?? ((unset = true), ''));
  return unset ? null : out;
}

/** The install methods of an entry as `install_plan` sends them (runtimes.rs `plan_method`, op install, no program found):
 *  a method's own publisher, else the first the entry's methods name; its own docs, else the entry's; a link as a page
 *  only; a command with its changes and needs, a need without a version as a program alone. `sha` stands for the
 *  command's hash. */
export function installMethods(agent: { docs: string; install?: EntryMethod[] }, vars: Readonly<Record<string, string>>, sha: (command: string) => string): InstallMethod[] {
  const list = agent.install ?? [];
  const publisher = { data: list.find((m) => m.publisher)?.publisher ?? '' };
  return list.flatMap((m): InstallMethod[] => {
    const base = { id: m.id, docs: m.docs ?? agent.docs, publisher: m.publisher ? { data: m.publisher } : publisher };
    if (m.link) return [{ kind: 'link', label: { key: LINK_LABEL }, link: m.link, ...base }];
    const command = expand(m.command!, vars);
    const folders = (m.changes ?? []).filter((x) => x.startsWith(CHANGE_FOLDER)).map((x) => expand(x.slice(CHANGE_FOLDER.length), vars));
    if (command == null || folders.includes(null)) return [];
    const changes = (m.changes ?? []).flatMap((x): InstallChange[] => (x === CHANGE_PATH_USER ? [{ kind: 'path_user' }] : x.startsWith(CHANGE_FOLDER) ? [{ kind: 'folder', path: expand(x.slice(CHANGE_FOLDER.length), vars)! }] : []));
    const needs = (m.needs ?? []).map((n) => { const [name, min] = n.includes(NEED_SEP) ? n.split(NEED_SEP) : [n, '']; return { name: name.trim(), min: min.trim() }; });
    const label = METHOD_LABELS[m.id] ? { key: METHOD_LABELS[m.id] } : { data: m.id };
    return [{ kind: 'command', label, shell: m.shell!, command, sha256: sha(command), source: m.source ?? null, changes, needs, auto_updates: m.auto_updates ?? null, interactive: !!m.interactive, ...base }];
  });
}

// -------------------------------------------------------------- an own sign-in's models (lib.rs, C4)

/** One of a runtime's own models as its own-login probe lists it (runtimes.rs `OwnModel`, `ready.models` §3.7). */
export type OwnModelRow = { id: string; name?: string; efforts?: Effort[]; thinking_off?: boolean; fast?: boolean; context_window?: number };
/** What nothing is known about (controls.rs `ModelCaps::unknown`). */
export const unknownCaps = (model: string): ModelCaps => ({
  model, efforts: [], default_effort: null, thinking: ['adaptive'], fast: false, ultracode: false, context_window: null, price: null, source: 'unknown',
});
/** What a runtime's own model can be asked for (lib.rs `own_model_caps`): its probe's row, nothing priced; a model the probe
 *  did not list is unknown. */
export function ownModelCaps(rows: readonly OwnModelRow[], model: string): ModelCaps {
  const m = rows.find((x) => x.id === model);
  if (!m) return unknownCaps(model);
  return {
    model, efforts: [...(m.efforts ?? [])], default_effort: null, thinking: m.thinking_off ? ['adaptive', 'off'] : ['adaptive'], fast: !!m.fast, ultracode: false,
    context_window: m.context_window ?? null, price: null, source: 'provider',
  };
}
/** The separator of an own sign-in's provider id (runtimes.rs `OWN_PROVIDER_SEP`): `<runtime>` for the runtime's default
 *  provider, `<runtime>:<provider>` for one it names (§8.3 step 3; `TaskInfo.provider`, `model_caps`). */
export const OWN_PROVIDER_SEP = ':';
/** The runtime an own sign-in's provider id belongs to (taskctl.rs `model_caps`): the id before the separator, or the id. */
export const ownRuntimeOf = (provider: string): string => provider.split(OWN_PROVIDER_SEP)[0];
/** The provider id of an own-login task (runtimes.rs `own_provider_id`): the runtime's own provider the request names
 *  (`pi:anthropic`), else the runtime's id alone for its default one. */
export const ownProviderId = (runtime: string, requested: string | null | undefined): string =>
  (requested?.startsWith(`${runtime}${OWN_PROVIDER_SEP}`) && requested.length > runtime.length + 1 ? requested : runtime);
