// Secure ADE's pi adapter: runs one task, or the doctor's probe, on the user's own pi in RPC mode (W9), and speaks host
// protocol v2 with the core (docs/host-protocol-v2.md; docs/runtime-spec.md §5.2). MR.7's adapter, grown from MR.3's
// spike: both auth modes, pi's tools by class with the core's restrictions applied (`-t`), the bash pi will use and the
// programs its search tools run on (fd, ripgrep), each with a doctor row of its own, the session's report in `ready`
// (the capabilities it narrows, its model, whether pi took it, what loaded) and the question dialog.
//
// Untrusted side of the boundary, as every adapter. In gateway mode it never holds the provider's key: pi's only
// provider is the core's gateway with the task's token, registered by the bridge (bridge.ts), and pi runs with a pi
// folder of the task's own (`--agent-dir`), so none of the user's providers or logins load. In own-login mode pi
// uses the user's own pi folder (its sign-in and settings, nothing else: §4.2 `isolation`) and talks to its provider
// itself (§7.2). In both modes none of the user's or the repository's extensions, skills, prompt templates, context
// files or MCP servers load (`-ne -nc -ns -np --no-mcp -na`), and every tool call goes back to the core before it
// runs: the bridge's `tool_call` handler asks this adapter (an RPC dialog), and this adapter asks the core
// (`tool_call`, phase "pre", a call that can wait for a person).
//
// pi side (RPC, JSON lines split at LF only): commands with ids, their `response`, the session's events, and the
// extension-UI dialogs of the bridge (`extension_ui_request` / `extension_ui_response`).
// core side (v2, ../shared/): init, then user_message, command, reply, stop; ready, event, request, cancel, reply,
// fatal.
//
// pi runs as `<runner> <exe>`: the core's detection gives the package's `dist/bundle/rpc-entry.js` and the Node that
// runs it (init.runtime.exe and init.runtime.runner, §11.1: the entry's `runners.node`, pi's own Node first), never a
// `.cmd` launcher (W25).
//
// Model names. In gateway mode a model is the core's own id (pi's provider is the bridge's `ade`). In own-login mode
// the models are pi's and are named as pi names them, `<provider>/<id>`: the probe's `ready.models`, `init.model.id`,
// `set_model.model` and every event's `model`.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeLine, readLines } from '../shared/framing.ts';
import type { Answer, AppTool, CheckRow, Command, Effort, Init, QuestionView, Ready, TurnReason } from '../shared/protocol.ts';
import { COMMAND_UNKNOWN, HOST, PROTOCOL } from '../shared/protocol.ts';
import { Peer } from '../shared/requests.ts';
import { ASK_USER, DIALOG, SETTINGS_ENV, TOOL_PREFIX, type BridgeSettings } from './bridge.ts';

/** The bridge pi loads (`-e`). */
export const BRIDGE = fileURLToPath(new URL('./bridge.ts', import.meta.url));
/** The provider the bridge registers for the core's gateway; pi's models are then `ade/<model id>` (§5.2). */
export const PROVIDER = 'ade';
/** The gateway's formats (init.auth.format) as pi's model APIs (W16). */
export const FORMAT_API: Readonly<Record<string, string>> = { anthropic: 'anthropic-messages' };
/** pi's built-in tools of a task (§5.2 `-t`); the bridge's app tools are added. pi's defaults leave grep, find and ls
 *  off, which would send every search and listing through the shell (W29). */
export const BUILTIN_TOOLS = ['read', 'write', 'edit', 'bash', 'grep', 'find', 'ls'] as const;
/** The class of each of pi's own tools (Appendix C.2, the tool map `pi`). The bridge's app tools are `app_tool`, and
 *  its question tool (`ade_ask_user`) is `ask_user`. */
export const TOOL_CLASS: Readonly<Record<string, string>> = {
  read: 'read', write: 'write', edit: 'edit', bash: 'run_command', powershell: 'run_command', grep: 'search', find: 'search', ls: 'list',
};
/** The classes the adapter switches off at the core's request (`init.restrictions.off`) by leaving their tools out of
 *  `-t`: §2.1's `gate.switch_off` for pi, which the entry declares. pi contains nothing (`gate.contain` is empty). */
export const SWITCH_OFF: readonly string[] = ['write', 'edit', 'run_command', 'search', 'list'];
/** The classes pi has no tool for in any session (W29: no web tool; nor a sub-agent, workflow, skill, plan or internal
 *  tool: `-t` allows C.2's tools alone); the entry declares them `off`. */
export const NEVER: readonly string[] = ['web_fetch', 'web_search', 'spawn_agent', 'workflow', 'skill', 'plan', 'internal'];
/** pi's shell tools: bash where one is found, else PowerShell in its place (§5.2 "Bash"). */
export const SHELL_TOOLS = { bash: 'bash', powershell: 'powershell' } as const;
/** pi's flags that keep everything of the user's and the repository's out of a task (§5.2, D23): no extension but the
 *  bridge, no trust-gated project configuration, no context files, no skills, no prompt templates, no MCP, no session
 *  written. */
export const ISOLATION_FLAGS = ['-ne', '-na', '-nc', '-ns', '-np', '--no-mcp', '--no-session'] as const;
/** The part of the user's and the repository's configuration (§4.2 `isolation`) each of those flags keeps out: a part
 *  the session may load (`init.runtime.isolation.loads`) drops its flag. `-na` (the repository's trust-gated files) and
 *  `--no-session` stay in every session. */
export const PART_FLAGS: Readonly<Record<string, string>> = { extensions: '-ne', context_files: '-nc', skills: '-ns', commands: '-np', mcp: '--no-mcp' };
/** The parts pi's own folder holds (auth.json; settings.json and models.json): they load with the user's folder in
 *  own-login mode, and never in gateway mode, where pi's folder is the task's own (§5.2). */
export const FOLDER_PARTS: readonly string[] = ['sign_in', 'settings'];
/** No network of pi's own in a task, in both modes: no version check, no catalog refresh (pi's cli.md `--offline`). */
export const OFFLINE = '--offline';
/** The variable that names the user's pi folder, and that folder under the user's profile when it is unset (pi's
 *  configuration.md). It reaches pi in own-login mode only. */
export const AGENT_DIR_ENV = 'PI_CODING_AGENT_DIR';
export const DEFAULT_AGENT_DIR = ['.pi', 'agent'] as const;
/** pi's settings file in its folder, and the key that names its bash (pi's settings.md). */
export const SETTINGS_FILE = 'settings.json';
export const SHELL_PATH_KEY = 'shellPath';
/** Where pi looks for bash when no `shellPath` names one (pi's windows.md; utils/shell.js `getShellConfig`): Git Bash
 *  under the program folders these variables name; then the bash of the Git whose git.exe is on PATH (`git var
 *  GIT_SHELL_PATH` names `<root>\usr\bin\sh.exe`, pi takes `<root>\bin\bash.exe`); then bash.exe on PATH. */
export const GIT_BASH_ROOTS = ['ProgramFiles', 'ProgramFiles(x86)'] as const;
export const GIT_BASH = ['Git', 'bin', 'bash.exe'] as const;
export const WHERE = 'where';
export const GIT_EXE = 'git.exe';
export const BASH_EXE = 'bash.exe';
export const GIT_SHELL_ARGS = ['var', 'GIT_SHELL_PATH'] as const;
export const GIT_SHELL_SUFFIX = ['usr', 'bin', 'sh.exe'] as const;
export const GIT_ROOT_BASH = ['bin', 'bash.exe'] as const;
/** How long one of those lookups (where, git) may take, as pi allows it. */
export const LOOKUP_MS = 5000;
/** The adapter's own doctor row (§3.7 `checks`, §5.2 "Bash"): its id and its label, a catalog key the core shows as
 *  the registry text `{key: "doctor.check.shell"}`. */
export const SHELL_CHECK = { id: 'shell', label: 'doctor.check.shell' } as const;
/** pi's search tools and the programs they run on (pi's utils/tools-manager.js): `find` runs fd and `grep` runs
 *  ripgrep. pi looks for each in its folder's `bin` (config.js `getBinDir`), then on PATH by these names (a program
 *  Node starts without a shell: an .exe), and else downloads it, which no task lets it do (`--offline`): there the tool
 *  answers that the program is unavailable. So a tool whose program is not on this machine is left out of `-t`, and
 *  its class is reported off when no tool of it is left (§2.2). */
export const SEARCH_PROGRAMS: Readonly<Record<string, { file: string; names: readonly string[] }>> = {
  find: { file: 'fd.exe', names: ['fd.exe', 'fdfind.exe'] },
  grep: { file: 'rg.exe', names: ['rg.exe'] },
};
/** pi's folder of the programs it manages, in a pi folder (config.js `getBinDir`). */
export const BIN_DIR = 'bin';
/** The adapter's doctor row of pi's search programs: pass with the programs pi will use, warn with what is missing and
 *  where the adapter looked. Its label a catalog key, as the shell row's. */
export const SEARCH_CHECK = { id: 'search', label: 'doctor.check.search' } as const;
/** pi's thinking levels, lowest first (W10). Those that are no effort of the core's are hidden from the model's
 *  level map (`levelMap`); "off" is pi's own and stays. */
export const PI_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
/** The core's effort levels (§3.4), which pi names the same (W10). */
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
/** The levels a model offers only when its level map gives them a provider value; the others it offers unless the map
 *  hides them (pi's models-configuration.md `thinkingLevelMap`). */
export const OPT_IN_LEVELS: readonly string[] = ['xhigh', 'max'];
/** pi's thinking level when nothing names one: its setting `defaultThinkingLevel`, unset in the task's own pi folder
 *  (pi's settings.md). A task whose effort is the model's default (`null`) runs on it. */
export const PI_DEFAULT_LEVEL = 'medium';
/** What a gateway session can do less than the entry declares (§2.2 "Reported"): pi switches only among its
 *  provider's models, and the bridge registers the task's model alone, since `init` describes no other (MR.3's
 *  finding 1), so the core offers no model switch there. */
export const GATEWAY_NARROWED = { model_switch: 'none' } as const;
/** The adapter's own files in the task's state folder (which is also pi's folder in gateway mode). Not `system.md`:
 *  `<agent-dir>/SYSTEM.md` replaces pi's system prompt, and Windows' file names ignore case (pi's configuration.md). */
export const STATE_FILES = { folder: 'secure-ade', system: 'system-append.md', bridge: 'bridge-' } as const;
/** The variables pi inherits from the adapter (the core already cleared the adapter's own to its list, F1): system
 *  basics only, as the Claude Code adapter passes them. */
export const PASS_ENV = [
  'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'PATH', 'TEMP', 'TMP', 'USERPROFILE',
  'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)',
  'ProgramW6432', 'CommonProgramFiles', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'USERNAME',
] as const;
/** pi's dialog methods, which wait for an answer (pi's rpc-extension-ui.md); the rest are notifications. */
export const WAITING_METHODS = ['select', 'confirm', 'input', 'editor'] as const;
/** pi's stop reasons: pi-ai's `StopReason` as pi 1.11.0's typings declare it (dist/types.d.ts); the probe compares it
 *  with the installed pi (tests/probe-runtimes.mjs). */
export const PI_STOP_REASONS = ['pending', 'stop', 'length', 'toolUse', 'error', 'aborted', 'deferred'] as const;
/** The stop reasons that end a turn otherwise than completed; an aborted run is `interrupted` whatever its last
 *  message said (§5.2). */
export const STOP_REASONS: Readonly<Record<string, TurnReason>> = { length: 'limit_tokens', error: 'error', aborted: 'interrupted' };
/** The model service's own stop reasons (pi-ai's `rawStopReason`, kept on the message as the provider sent it) for an
 *  ending pi folds into another stop reason: a refusal, which pi-ai reports as an error stop (anthropic-messages
 *  `mapStopReason`: `refusal`; OpenAI's `content_filter`). */
export const RAW_STOP_REASONS: Readonly<Record<string, TurnReason>> = { refusal: 'refused', content_filter: 'refused' };
/** The statuses of a failed model request (pi's error text starts with the status, E15) that name a turn's end of their
 *  own: the sign-in the service refused. */
export const STATUS_REASONS: Readonly<Record<string, TurnReason>> = { 401: 'auth' };
/** pi's compaction reasons in v2's words (pi's json.md: manual, threshold, overflow). */
export const COMPACTION_REASONS: Readonly<Record<string, 'auto' | 'manual' | 'overflow'>> = { manual: 'manual', threshold: 'auto', overflow: 'overflow' };
/** Characters of a tool result the core sees (`result.preview`), as the Claude Code adapter sends them. */
export const PREVIEW_CHARS = 1500;
/** Characters of a failed command's error text. */
export const ERROR_CHARS = 300;
/** Characters of pi's last words kept for a `fatal` when it ends unasked. */
export const STDERR_CHARS = 4000;
/** How long an app tool's call may wait for the core before the model is told it was given up (GP-02); a slow tool
 *  (run_check) waits as long as the core takes, and so does a question, which waits for a person. */
export const APP_TOOL_WAIT_MS = 10 * 60 * 1000;
/** How long pi may take to end after its input closes before the adapter ends it. */
export const EXIT_WAIT_MS = 15_000;
/** What stands in pi's words, and in the adapter's log, for the task's token (the gateway's key and the proxy's
 *  password). */
export const TOKEN_MARK = '[task-token]';
/** Model text: a request the runtime gave up on, and a task that is ending. */
export const ABORTED = 'Aborted';
export const STOPPED = 'Task stopped';
/** Model text: the user's answers as the question tool's result (§3.6: "a text block for an app tool"), each
 *  question with its labels and the user's own words joined, its notes after them; and what the model gets when no
 *  one could be asked. */
export const ANSWER_INTRO = 'User has answered your questions: ';
export const ANSWER_JOIN = ', ';
export const ANSWER_END = ". You can now continue with the user's answers in mind.";
export const NOT_ASKED = 'Secure ADE could not ask the user this question. Decide yourself and say what you assumed.';

// ----------------------------------------------------------------------------- models (pure: the tests read them)

type Model = Init['model'];
type ReadyModel = NonNullable<Ready['models']>[number];
/** A model as pi's RPC gives it (rpc-commands.md "Model object"). */
export type PiModel = { id: string; name?: string; provider: string; reasoning?: boolean; thinkingLevelMap?: Record<string, string | null>; contextWindow?: number };

/** pi's level map for a model of the core's (E6): each effort the model has is sent as itself, every other level
 *  is hidden (null). "off" is not mapped: pi turns thinking off itself. */
export function levelMap(efforts: readonly Effort[]): Record<string, string | null> {
  return Object.fromEntries(PI_LEVELS.filter((l) => l !== 'off').map((l) => [l, (efforts as readonly string[]).includes(l) ? l : null]));
}

/** The task's model as pi's model entry (pi's models-configuration.md). A reasoning model gets adaptive thinking with
 *  the effort as `output_config.effort`, the form Claude Code sends through the same gateway (E6); without it pi sends
 *  budget thinking and clamps xhigh and max to high. The gateway prices the tokens itself (§7.3), so the entry has no
 *  prices of its own. Its output limit is pi's default: `init.model` names none (MR.3's finding 2). */
export function piModel(m: Model): object {
  return {
    id: m.id,
    name: m.id,
    reasoning: m.reasoning,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ...(m.context_window ? { contextWindow: m.context_window } : {}),
    ...(m.reasoning ? { thinkingLevelMap: levelMap(m.efforts), compat: { forceAdaptiveThinking: true } } : {}),
  };
}

/** A model's name as the core gives it (the header's "Model names"). */
export function modelName(provider: string, id: string, ownLogin: boolean): string {
  return ownLogin ? `${provider}/${id}` : id;
}

/** An own-login model's name as pi's provider and model id, split at the first "/": pi's provider ids hold none, and
 *  its model ids may (openrouter's do). */
export function ownModel(name: string): { provider: string; modelId: string } {
  const at = name.indexOf('/');
  return { provider: name.slice(0, at), modelId: name.slice(at + 1) };
}

/** The core's effort levels a pi model offers: none without reasoning; else low to high unless its level map hides
 *  them, and xhigh and max only where it maps them. */
export function modelEfforts(m: PiModel): Effort[] {
  if (!m.reasoning) return [];
  const map = m.thinkingLevelMap ?? {};
  return EFFORTS.filter((l) => (OPT_IN_LEVELS.includes(l) ? typeof map[l] === 'string' : map[l] !== null));
}

/** One model as `ready.models` lists it (§3.7). A reasoning model can run with thinking off (pi's level "off"). */
export function modelRow(m: PiModel, ownLogin: boolean): ReadyModel {
  return {
    id: modelName(m.provider, m.id, ownLogin), ...(m.name ? { name: m.name } : {}), efforts: modelEfforts(m),
    ...(m.reasoning ? { thinking_off: true } : {}), ...(m.contextWindow ? { context_window: m.contextWindow } : {}),
  };
}

/** The session's sign-in (§3.7 `ready.account`). Gateway mode: pi's key is the core's token, which the bridge gave its
 *  provider. Own login: pi lists a provider's models, and selects one, only when its sign-in works (§5.2), so a model is
 *  the sign-in; how the user signed in is not pi's to say over RPC, so it names no kind. The core ends an own-login task
 *  whose `ready` says it is not signed in (`runtime.not_signed_in`). */
export function account(ownLogin: boolean, hasModel: boolean): NonNullable<Ready['account']> {
  return ownLogin ? { signed_in: hasModel } : { signed_in: true, kind: 'api_key' };
}

/** Whether pi took the task's model (§3.7 `applied.controls`). `--model` matches names loosely and pi starts without
 *  a model it cannot find, so a task on another model or on none ends before its first request. */
export function appliedModel(model: PiModel | undefined, init: Init): 'ok' | 'rejected' {
  if (!model) return 'rejected';
  const want = init.auth.mode === 'gateway' ? { provider: PROVIDER, modelId: init.model.id } : ownModel(init.model.id);
  return model.provider === want.provider && model.id === want.modelId ? 'ok' : 'rejected';
}

// ----------------------------------------------------------------------------- the session's tools and report (pure)

/** A tool's class (Appendix C.2). */
export function toolClass(tool: string): string {
  return TOOL_CLASS[tool] ?? (tool === TOOL_PREFIX + ASK_USER ? 'ask_user' : 'app_tool');
}

/** The tools pi declares to the model (`-t`, an allowlist of built-in and extension tools alike, W29), before the
 *  core's restrictions: `shell` is the shell tool (bash, or PowerShell where no bash is found); a search tool whose
 *  program is missing is left out (SEARCH_PROGRAMS). */
export function piTools(init: Init, shell: string, search: SearchFound): string[] {
  const builtin = BUILTIN_TOOLS.map((t) => (t === SHELL_TOOLS.bash ? shell : t)).filter((t) => search.programs[t] !== null);
  return [...builtin, ...init.app_tools.map((t) => TOOL_PREFIX + t.id)];
}

/** The core's restrictions (§2.3) applied to the session's tools: a class to switch off loses its tools where pi can
 *  switch it off; a class with no tool in the session cannot occur and needs nothing; any other class the core names
 *  (one pi has tools for but cannot switch off, or one to contain) fails the task (`host.restriction_failed`). */
export function restrict(tools: readonly string[], r: Init['restrictions']): { tools: string[]; off: string[]; failed: string[] } {
  const off = r.off.filter((c) => SWITCH_OFF.includes(c) && tools.some((t) => toolClass(t) === c));
  const left = tools.filter((t) => !off.includes(toolClass(t)));
  const failed = [...new Set([...r.off, ...r.contain])].filter((c) => left.some((t) => toolClass(t) === c));
  return { tools: left, off, failed };
}

/** The capabilities a session reports (§2.2, §2.3): every class of pi's own tools that has no tool in the session
 *  (switched off at the core's request, or a search whose programs are missing) is off, as are the classes pi has no
 *  tool for; in gateway mode no model switch. A report only narrows what the entry declares. */
export function sessionCaps(tools: readonly string[], gateway: boolean): object {
  const none = SWITCH_OFF.filter((c) => !tools.some((t) => toolClass(t) === c));
  return { gate: { coverage: { '*': 'pre', ...Object.fromEntries([...NEVER, ...none].map((c) => [c, 'off'])) } }, ...(gateway ? GATEWAY_NARROWED : {}) };
}

/** pi's isolation flags for the session and the parts it loads (§4.2 `isolation`, `ready.isolation`). */
export function isolation(init: Init): { flags: string[]; loads: string[] } {
  const may = init.runtime.isolation.loads;
  const loaded = Object.keys(PART_FLAGS).filter((part) => may.includes(part));
  return {
    flags: ISOLATION_FLAGS.filter((f) => !loaded.some((part) => PART_FLAGS[part] === f)),
    loads: [...(init.auth.mode === 'own_login' ? FOLDER_PARTS : []), ...loaded],
  };
}

// ----------------------------------------------------------------------------- bash (pure, its effects passed in)

/** The user's pi folder (pi's configuration.md "Agent directory"). */
export function userAgentDir(env: Record<string, string | undefined>): string {
  return env[AGENT_DIR_ENV] || path.join(env.USERPROFILE as string, ...DEFAULT_AGENT_DIR);
}

/** The folders whose settings may name pi's bash: the user's pi folder, which pi reads itself in own-login mode; in
 *  gateway mode also the folder pi's installer writes `shellPath` to, which does not follow AGENT_DIR_ENV (W28). */
export function settingsDirs(env: Record<string, string | undefined>, ownLogin: boolean): string[] {
  const own = userAgentDir(env);
  const installer = path.join(env.USERPROFILE as string, ...DEFAULT_AGENT_DIR);
  return ownLogin || own === installer ? [own] : [own, installer];
}

/** A `shellPath` as pi reads it (utils/paths.js `normalizePath`): a Git Bash, MSYS, Cygwin or WSL drive path
 *  (`/c/…`, `/mnt/c/…`, `/cygdrive/c/…`) as a Windows path, and a leading `~` as the user's profile. */
export function normalizeShellPath(p: string, home: string): string {
  const drive = !p.startsWith('/') || p.startsWith('//') || p.includes(path.win32.sep) ? null : /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i.exec(p);
  const q = drive ? `${drive[1].toUpperCase()}:${path.win32.sep}${(drive[2] ?? '').replaceAll('/', path.win32.sep)}` : p;
  if (q === '~') return home;
  return q.startsWith('~/') || q.startsWith('~' + path.win32.sep) ? path.win32.join(home, q.slice(2)) : q;
}

/** The first `shellPath` the settings of `dirs` name, as pi reads it. A settings file pi cannot parse names none: pi
 *  then runs on its defaults (settings-manager.js). */
export function userShellPath(dirs: readonly string[], read: (file: string) => string | null, home: string): string | null {
  for (const dir of dirs) {
    const text = read(path.join(dir, SETTINGS_FILE));
    if (text === null) continue;
    let v: unknown;
    try {
      v = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)?.[SHELL_PATH_KEY];
    } catch {
      continue;
    }
    if (typeof v === 'string' && v) return normalizeShellPath(v, home);
  }
  return null;
}

/** What the search for bash may do: whether a file is there, the first match of `where` on pi's PATH, and the shell
 *  a git.exe reports. */
export type ShellIo = { exists(p: string): boolean; where(exe: string): string | null; gitShell(git: string): string | null };
/** The bash pi will use, or none, and the files the search looked at (the doctor row's evidence when none is found). */
export type BashFound = { bash: string | null; checked: string[] };

/** pi's search for bash (utils/shell.js `getShellConfig`), in its order. A `shellPath` that names no file finds none:
 *  pi does not look further then, and its bash tool fails. */
export function findBash(shellPath: string | null, env: Record<string, string | undefined>, io: ShellIo): BashFound {
  if (shellPath) return { bash: io.exists(shellPath) ? shellPath : null, checked: [shellPath] };
  const checked: string[] = [];
  for (const v of GIT_BASH_ROOTS) {
    const root = env[v];
    if (!root) continue;
    const p = path.win32.join(root, ...GIT_BASH);
    checked.push(p);
    if (io.exists(p)) return { bash: p, checked };
  }
  const git = io.where(GIT_EXE);
  const shell = git ? io.gitShell(git) : null;
  const suffix = path.win32.join(...GIT_SHELL_SUFFIX);
  if (shell && shell.toLowerCase().endsWith((path.win32.sep + suffix).toLowerCase())) {
    const p = path.win32.join(shell.slice(0, -suffix.length), ...GIT_ROOT_BASH);
    checked.push(p);
    if (io.exists(p)) return { bash: p, checked };
  }
  return { bash: io.where(BASH_EXE), checked };
}

/** The doctor row of the shell (§5.2 "Bash"): pass with the bash pi will use, or warn (pi runs its commands in
 *  PowerShell) with the files looked at. */
export function shellRow(found: BashFound): CheckRow {
  const row = { id: SHELL_CHECK.id, label: SHELL_CHECK.label };
  if (found.bash) return { ...row, state: 'pass', evidence: found.bash };
  return { ...row, state: 'warn', ...(found.checked.length ? { evidence: found.checked.join('\n') } : {}) };
}

/** Where a search tool's program is: a file in a pi folder's `bin`, or one PATH gives. */
export type SearchProgram = { file: string; onPath: boolean };
/** The program of each search tool (SEARCH_PROGRAMS), or null; and, for a missing one, the places looked. */
export type SearchFound = { programs: Record<string, SearchProgram | null>; looked: Record<string, string[]> };

/** pi's search for its search programs, in its order (tools-manager.js `getToolPath`): the `bin` of each pi folder in
 *  `dirs` (pi's own folder of the session, and in gateway mode the user's folders, where pi kept the programs it
 *  downloaded before), then PATH. Programs the user already has; nothing is downloaded. */
export function findSearch(dirs: readonly string[], io: Pick<ShellIo, 'exists' | 'where'>): SearchFound {
  const programs: Record<string, SearchProgram | null> = {};
  const looked: Record<string, string[]> = {};
  for (const [tool, p] of Object.entries(SEARCH_PROGRAMS)) {
    const files = dirs.map((d) => path.win32.join(d, BIN_DIR, p.file));
    const file = files.find((f) => io.exists(f));
    let found: SearchProgram | null = file ? { file, onPath: false } : null;
    for (const n of p.names) {
      if (found) break;
      const w = io.where(n);
      if (w) found = { file: w, onPath: true };
    }
    programs[tool] = found;
    if (!found) looked[tool] = [...files, ...p.names.map((n) => `PATH ${n}`)];
  }
  return { programs, looked };
}

/** The doctor row of pi's search programs: pass with each program pi will use, or warn (a search tool is left out)
 *  with the programs found and, for each missing one, the places looked. */
export function searchRow(found: SearchFound): CheckRow {
  const row = { id: SEARCH_CHECK.id, label: SEARCH_CHECK.label };
  const have = Object.values(found.programs).flatMap((p) => (p ? [p.file] : []));
  const missing = Object.values(found.looked).flat();
  return { ...row, state: missing.length ? 'warn' : 'pass', evidence: [...have, ...missing].join('\n') };
}

/** The programs a gateway session's own pi folder gets (`<state_dir>/bin`, where pi looks first): those found in a pi
 *  folder of the user's, which that session's pi does not read. pi finds those on PATH itself; in own-login mode its
 *  folder is the user's, where it finds them itself too. */
export function searchCopies(found: SearchFound, init: Init): { from: string; to: string }[] {
  if (init.auth.mode !== 'gateway') return [];
  return Object.entries(found.programs).flatMap(([tool, p]) => (p && !p.onPath ? [{ from: p.file, to: path.join(init.runtime.state_dir, BIN_DIR, SEARCH_PROGRAMS[tool].file) }] : []));
}

// ----------------------------------------------------------------------------- launch (pure: the tests read them)

/** What the bridge reads (bridge.ts). The provider only in gateway mode and with a model (a probe has none). */
export function bridgeSettings(init: Init): BridgeSettings {
  const auth = init.auth;
  return {
    provider: auth.mode === 'gateway' && init.model.id
      ? { name: PROVIDER, config: { name: auth.provider.name, baseUrl: auth.base_url, apiKey: auth.token, api: FORMAT_API[auth.format], models: [piModel(init.model)] } }
      : null,
    app_tools: init.app_tools.map((t) => ({ id: t.id, description: t.description, input_schema: t.input_schema })),
    settle: init.settle !== undefined,
  };
}

/** The thinking level of the task's controls: off, the effort, or pi's default for the model's default. */
export function thinkingLevel(thinking: 'adaptive' | 'off', effort: Effort | null): string {
  return thinking === 'off' ? 'off' : effort ?? PI_DEFAULT_LEVEL;
}

/** Everything a launch is decided from, before pi starts: the bash and the search programs, the tools with the
 *  restrictions applied (and the classes switched off, or those that cannot be), the isolation flags and the parts that
 *  load. */
export type Plan = { shell: BashFound; search: SearchFound; tools: string[]; off: string[]; failed: string[]; flags: string[]; loads: string[] };
export function launchPlan(init: Init, shell: BashFound, search: SearchFound): Plan {
  const tools = piTools(init, shell.bash ? SHELL_TOOLS.bash : SHELL_TOOLS.powershell, search);
  return { shell, search, ...restrict(tools, init.restrictions), ...isolation(init) };
}

/** How pi starts (§5.2 "Launch"): the program, its arguments, its folder. Gateway mode: a pi folder of the task's own
 *  (none of the user's providers or logins) and only the gateway's models. Own-login mode: the user's pi folder, and
 *  the model as pi names it. */
export function piLaunch(init: Init, files: { system: string }, plan: Plan): { command: string; args: string[]; cwd: string } {
  const args = [
    init.runtime.exe, ...plan.flags, '-e', BRIDGE,
    '--thinking', thinkingLevel(init.controls.thinking, init.controls.effort),
    '-t', plan.tools.join(','),
    '--append-system-prompt', files.system,
  ];
  if (init.auth.mode === 'gateway') {
    args.push('--agent-dir', init.runtime.state_dir, OFFLINE);
    if (init.model.id) args.push('--models', `${PROVIDER}/*`, '--provider', PROVIDER, '--model', init.model.id);
  } else {
    args.push(OFFLINE);
    if (init.model.id) {
      const m = ownModel(init.model.id);
      args.push('--provider', m.provider, '--model', m.modelId);
    }
  }
  args.push(...init.runtime.launch.args);
  return init.runtime.runner ? { command: init.runtime.runner, args, cwd: init.cwd } : { command: args[0], args: args.slice(1), cwd: init.cwd };
}

/** pi's environment: system basics, the core's egress proxy, the user's pi folder in own-login mode, the core's
 *  settings for the processes the agent starts (its git settings), the entry's launch variables, and the bridge's
 *  settings file. */
export function piEnv(init: Init, bridgeFile: string, from: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of PASS_ENV) {
    const v = from[k];
    if (v !== undefined) env[k] = v;
  }
  const noProxy = init.proxy.no_proxy.join(',');
  Object.assign(env, {
    HTTPS_PROXY: init.proxy.url, HTTP_PROXY: init.proxy.url, https_proxy: init.proxy.url, http_proxy: init.proxy.url,
    NO_PROXY: noProxy, no_proxy: noProxy, GIT_TERMINAL_PROMPT: '0',
  });
  const agentDir = from[AGENT_DIR_ENV];
  if (init.auth.mode === 'own_login' && agentDir) env[AGENT_DIR_ENV] = agentDir;
  Object.assign(env, init.env, init.runtime.launch.env, { [SETTINGS_ENV]: bridgeFile });
  return env;
}

/** The task's secrets that pi's words and the adapter's log never show: the gateway's key, and the proxy's password,
 *  which is the task's token in both modes. */
export function secrets(init: Init): string[] {
  const proxy = new URL(init.proxy.url).password;
  return [...new Set([...(init.auth.mode === 'gateway' ? [init.auth.token] : []), ...(proxy ? [proxy] : [])])];
}

// ----------------------------------------------------------------------------- questions (pure)

/** One question of the question tool's input as the core validated it at the gate (§1.4: the policy refuses a
 *  malformed one): AskUserQuestion's shape, with an optional id of the model's. */
type ToolQuestion = { id?: unknown; question: string; header: string; multiSelect: boolean; options: { label: string; description: string; preview?: string }[] };

/** The tool's questions as the card shows them (§3.6 `QuestionView`): each with the model's own id where it gave one,
 *  else its position, so two questions with the same text stay apart (F31). */
export function questionViews(questions: readonly ToolQuestion[]): QuestionView[] {
  return questions.map((q, i) => ({
    id: typeof q.id === 'string' && q.id ? q.id : String(i), question: q.question, header: q.header, multi: q.multiSelect,
    options: q.options.map((o) => ({ label: o.label, description: o.description, ...(o.preview !== undefined ? { preview: o.preview } : {}) })),
  }));
}

/** The user's answers as the tool's text: each answered question with its labels (in the options' order, as the core
 *  sends them) and the user's own words, then the notes. */
export function answerText(questions: readonly QuestionView[], answer: Answer): string {
  const said = questions.flatMap((q) => {
    const a = answer.answers.find((x) => x.id === q.id);
    if (!a) return [];
    const words = [...a.labels, ...(a.other ? [a.other] : [])].join(ANSWER_JOIN);
    return [`"${q.question}"="${words}"${a.notes ? ` (notes: ${a.notes})` : ''}`];
  });
  return ANSWER_INTRO + said.join(ANSWER_JOIN) + ANSWER_END;
}

/** The core's reply to a `question` as the tool's result: the answers, or its words when nobody may answer
 *  (`declined`, model text), or NOT_ASKED when the core asked no one (a core that does not serve questions answers
 *  `request.unknown`, §3.2). */
export function questionResult(questions: readonly QuestionView[], reply: Record<string, unknown>): { ok: boolean; text: string } {
  if (reply.answer) return { ok: true, text: answerText(questions, reply.answer as Answer) };
  return { ok: false, text: typeof reply.declined === 'string' ? reply.declined : NOT_ASKED };
}

// ----------------------------------------------------------------------------- pi's records as v2 events (pure)

type PiUsage = { input: number; output: number; cacheRead: number; cacheWrite: number; cacheWrite1h?: number; reasoning?: number; cost: { total: number; totalFromProvider?: boolean } };
type PiBlock = { type: string; text?: string; thinking?: string; redacted?: boolean };
export type PiMessage = { role: string; content: PiBlock[] | string; provider?: string; model?: string; responseId?: string; usage?: PiUsage; stopReason?: string; rawStopReason?: string; errorMessage?: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PiRecord = { type: string; [field: string]: any };

/** What the records of one session-level run (a v2 turn) said so far. */
export type TurnState = {
  /** Assistant messages seen in the session; their ids name text blocks (`m<n>:<block>`) and responses. */
  seq: number;
  current: string | null;
  last: PiMessage | null;
  /** The model's responses in this turn (`turn_end.model_turns`). */
  turns: number;
  model: string | null;
  /** Own-login mode: a response's cost is pi's to report (in gateway mode the core prices it, §7.3), and models are
   *  named as pi names them. */
  ownLogin: boolean;
};
export const turnState = (ownLogin: boolean): TurnState => ({ seq: 0, current: null, last: null, turns: 0, model: null, ownLogin });

const count = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : 0);
const textOf = (content: PiMessage['content'] | undefined) =>
  typeof content === 'string' ? content : (content ?? []).filter((b) => b.type === 'text' && b.text).map((b) => b.text).join('\n\n');
const nameOf = (m: PiMessage, ownLogin: boolean) => modelName(String(m.provider), String(m.model), ownLogin);

/** A tool result's content as text for the core, cut at PREVIEW_CHARS. */
export function preview(content: unknown): string {
  const s = Array.isArray(content) ? content.map((b) => (b?.type === 'text' ? String(b.text ?? '') : `[${b?.type}]`)).join('\n') : typeof content === 'string' ? content : JSON.stringify(content ?? '');
  return s.length > PREVIEW_CHARS ? s.slice(0, PREVIEW_CHARS) + `\n… (${s.length - PREVIEW_CHARS} more chars)` : s;
}

/** One response's usage (W16) in v2's units (§3.5): pi's counts already follow them (input without the cache, output
 *  with the reasoning), and pi's are final at `message_end`. In own-login mode it carries pi's price, an estimate
 *  unless the provider gave it. A response with no token at all (a request that never reached the model) is no
 *  usage. */
export function usageEvent(m: PiMessage, id: string, ownLogin: boolean): object | null {
  const u = m.usage;
  if (!u) return null;
  const tokens = {
    input: count(u.input), output: count(u.output), cache_read: count(u.cacheRead), cache_write: count(u.cacheWrite),
    ...(u.cacheWrite1h !== undefined ? { cache_write_1h: count(u.cacheWrite1h) } : {}),
    ...(u.reasoning !== undefined ? { reasoning: count(u.reasoning) } : {}),
  };
  if (tokens.input + tokens.output + tokens.cache_read + tokens.cache_write === 0) return null;
  return {
    kind: 'usage', response_id: m.responseId ?? id, ...(m.model ? { model: nameOf(m, ownLogin) } : {}), tokens,
    ...(ownLogin ? { cost: { amount: u.cost.total, currency: 'USD', estimate: u.cost.totalFromProvider !== true } } : {}),
    final: true,
  };
}

/** The HTTP status a pi error text starts with, when there is one (E15). */
const statusOf = (errorMessage: unknown) => /^(\d{3})\b/.exec(String(errorMessage ?? ''))?.[1];

/** pi's retry (auto_retry_start) as v2's numbers, with the status of the failure it retries. */
export function retryEvent(r: PiRecord): object {
  const status = statusOf(r.errorMessage);
  return { kind: 'retry', attempt: count(r.attempt), max: count(r.maxAttempts), ...(status ? { status: Number(status) } : {}), delay_ms: count(r.delayMs) };
}

/** One pi record as v2 events (§5.2's table). `agent_settled` is the turn's end and is the caller's (`turnEnd`). */
export function recordEvents(r: PiRecord, st: TurnState): object[] {
  switch (r.type) {
    case 'message_start':
      if (r.message?.role === 'assistant') st.current = `m${++st.seq}`;
      return [];
    case 'message_update': {
      const e = r.assistantMessageEvent;
      return e?.type === 'text_delta' && st.current ? [{ kind: 'text_delta', message_id: `${st.current}:${e.contentIndex}`, text: String(e.delta ?? '') }] : [];
    }
    case 'message_end': {
      const m = r.message as PiMessage | undefined;
      if (m?.role !== 'assistant') return [];
      const id = st.current ?? `m${++st.seq}`;
      st.current = null;
      st.last = m;
      const events: object[] = [];
      const name = m.model ? nameOf(m, st.ownLogin) : null;
      if (name && st.model !== null && name !== st.model) events.push({ kind: 'model', model: name });
      if (name) st.model = name;
      if (Array.isArray(m.content)) {
        m.content.forEach((b, i) => {
          if (b.type === 'text' && b.text) events.push({ kind: 'text', message_id: `${id}:${i}`, text: b.text });
          else if (b.type === 'thinking') events.push(b.redacted ? { kind: 'thinking', text: '', redacted: true } : { kind: 'thinking', text: String(b.thinking ?? '') });
        });
      }
      // The model service refused or failed: pi's words, as the Claude Code adapter says a failed request.
      if (m.stopReason === 'error' && m.errorMessage) events.push({ kind: 'error', code: HOST.apiError, message: m.errorMessage });
      // A model turn is a response the model gave; pi's own message for an abort or a refused request has none.
      const usage = usageEvent(m, id, st.ownLogin);
      if (usage) {
        events.push(usage);
        st.turns++;
      }
      return events;
    }
    case 'tool_execution_start':
      // Before the decision (W11): the window shows the step as waiting.
      return [{ kind: 'call', call_id: String(r.toolCallId), tool: String(r.toolName), input: r.args ?? {} }];
    case 'tool_execution_end':
      return [{ kind: 'result', call_id: String(r.toolCallId), is_error: r.isError === true, preview: preview(r.result?.content) }];
    case 'auto_retry_start':
      return [retryEvent(r)];
    case 'compaction_start':
      return [{ kind: 'compaction', phase: 'start', reason: COMPACTION_REASONS[r.reason] }];
    case 'compaction_end':
      return [{
        kind: 'compaction', phase: 'end', reason: COMPACTION_REASONS[r.reason],
        ...(r.result ? { tokens_before: count(r.result.tokensBefore), tokens_after: count(r.result.estimatedTokensAfter) } : {}),
      }];
    case 'extension_error':
      return [{ kind: 'error', code: HOST.runtimeError, message: String(r.error ?? '') }];
    default:
      return [];
  }
}

/** A turn's reason from how pi settled and the turn's last message (§5.2): an abort is `interrupted`; the service's own
 *  stop reason where pi folds it into another (RAW_STOP_REASONS: a refusal); the status of a failed request that names
 *  an ending (STATUS_REASONS: the sign-in); else pi's stop reason (STOP_REASONS: a length stop `limit_tokens`, an error
 *  stop `error`); anything else `completed`. */
export function turnReason(last: Pick<PiMessage, 'stopReason' | 'rawStopReason' | 'errorMessage'> | null, aborted: boolean): TurnReason {
  if (aborted) return 'interrupted';
  const raw = last?.rawStopReason;
  const status = last?.stopReason === 'error' ? statusOf(last.errorMessage) : undefined;
  return (raw !== undefined && RAW_STOP_REASONS[raw]) || (status !== undefined && STATUS_REASONS[status]) || (last?.stopReason !== undefined && STOP_REASONS[last.stopReason]) || 'completed';
}

/** The v2 turn end of a settled run. `errors`: pi's words for a turn that failed (an interrupt is no failure);
 *  `detail`: pi's last stop reason when it is not a plain stop. */
export function turnEnd(st: TurnState, aborted: boolean, durationMs: number): object {
  const last = st.last;
  const reason = turnReason(last, aborted);
  const text = textOf(last?.content);
  return {
    kind: 'turn_end', reason, is_error: reason !== 'completed', model_turns: st.turns, duration_ms: Math.max(0, Math.round(durationMs)),
    ...(text ? { text } : {}), ...(last?.errorMessage && reason !== 'interrupted' ? { errors: [last.errorMessage] } : {}), background_live: 0,
    ...(last?.stopReason && last.stopReason !== 'stop' ? { detail: last.stopReason } : {}),
  };
}

/** pi's session statistics as v2's context fields, when pi knows the context's size yet. */
export function contextData(stats: { contextUsage?: { tokens: number | null; contextWindow: number; percent: number | null } }, model: string): object | null {
  const c = stats.contextUsage;
  if (!c || c.tokens === null) return null;
  return { used: count(c.tokens), size: count(c.contextWindow), ...(c.percent !== null ? { percent: c.percent } : {}), model };
}

// ----------------------------------------------------------------------------- the process

const out = (msg: object) => process.stdout.write(encodeLine(msg));
const emit = (event: object) => out({ type: 'event', event });
const peer = new Peer(out, ERROR_CHARS);

let init: Init | null = null;
let pi: ChildProcess | null = null;
let piWords = '';
let bridgeFile = '';
let hidden: string[] = [];
/** No request reaches the core any more (the task is ending): what pi asks is answered here. */
let closed = false;
/** pi's end is expected (a stop, the core's input closed, a probe done). */
let ending = false;
/** The turn so far, and the requests of the dialogs pi has open: an interrupt withdraws them (`interrupt`). */
let st: TurnState = turnState(false);
let dialogs = new AbortController();
let runStarted: number | null = null;
/** The id of the last message the adapter gave pi: the one a turn's end answers (§3.6 `settle.message_id`). */
let lastSent = '';
/** Whether the core asked for a continue at this turn's last settle (§3.6 `continued`). */
let continued = false;
let effortNow: Effort | null = null;
let thinkingNow: 'adaptive' | 'off' = 'adaptive';
let modelNow = '';
let interrupting: Promise<object> | null = null;
let markStarted: () => void = () => {};
const started = new Promise<void>((r) => (markStarted = r));

const scrub = (s: string) => hidden.reduce((t, x) => t.replaceAll(x, TOKEN_MARK), s);
const toPi = (msg: object) => {
  if (pi?.stdin?.writable) pi.stdin.write(encodeLine(msg));
};

let rpcSeq = 0;
const rpcWaits = new Map<string, (r: PiRecord) => void>();
/** One RPC command: its data, or pi's error. */
function rpc(cmd: { type: string } & Record<string, unknown>): Promise<Record<string, unknown>> {
  const id = `a-${++rpcSeq}`;
  return new Promise((resolve, reject) => {
    rpcWaits.set(id, (r) => (r.success === true ? resolve((r.data ?? {}) as Record<string, unknown>) : reject(new Error(String(r.error ?? `${cmd.type} failed`)))));
    toPi({ id, ...cmd });
  });
}

/** What pi asks while the task ends, answered here: a refusal, no app answer, no continue. */
const endingAnswer = (kind: string): Record<string, unknown> =>
  kind === 'tool_call' ? { verdict: 'deny', message: STOPPED } : kind === 'settle' ? { continue: false } : { ok: false, text: STOPPED };

function finish() {
  closed = true;
  peer.settleAll(endingAnswer);
}

function exit(code: number): never {
  if (bridgeFile) fs.rmSync(bridgeFile, { force: true });
  process.exit(code);
}

/** pi's end: closes its input and waits for it, then ends it. */
async function endPi(): Promise<void> {
  ending = true;
  const child = pi;
  if (!child || child.exitCode !== null) return;
  const gone = new Promise<void>((r) => child.once('exit', () => r()));
  child.stdin?.end();
  const late = setTimeout(() => child.kill(), EXIT_WAIT_MS);
  await gone;
  clearTimeout(late);
}

/** One message for pi: started at once when pi is idle, else added to its run (`queue`: after it, `steer`: before
 *  its next model request). `prompt` with a queueing behaviour does both without a race (pi's AgentSession.prompt). */
async function send(id: string, text: string, steer: boolean) {
  await started;
  lastSent = id;
  try {
    await rpc({ type: 'prompt', message: text, streamingBehavior: steer ? 'steer' : 'followUp' });
  } catch (e) {
    const words = String((e as Error).message);
    emit({ kind: 'error', code: HOST.runtimeError, message: words });
    // A message pi refused while idle started no run: its turn ends here.
    if (runStarted === null) emit({ kind: 'turn_end', reason: 'error', is_error: true, model_turns: 0, duration_ms: 0, errors: [words], background_live: 0 });
  }
}

/** The run pi settled: the turn ends, the context's use follows. No dialog of the run is left: pi ends a run only
 *  when its dialogs were answered, or on the adapter's abort, which withdrew them (`interrupt`). */
function settled(aborted: boolean) {
  emit(turnEnd(st, aborted, runStarted === null ? 0 : Date.now() - runStarted));
  st = { ...turnState(st.ownLogin), seq: st.seq, model: st.model };
  runStarted = null;
  continued = false;
  rpc({ type: 'get_session_stats' }).then((s) => {
    const c = contextData(s, modelNow);
    if (c) emit({ kind: 'context', ...c });
  }, () => {});
}

/** A dialog of pi's: the bridge's become requests to the core, whose replies go back as the dialog's value; any other
 *  is cancelled (only the bridge is loaded). */
function onDialog(r: PiRecord) {
  if (!(WAITING_METHODS as readonly string[]).includes(r.method)) return;
  const titles: readonly string[] = Object.values(DIALOG);
  if (r.method !== 'input' || !titles.includes(r.title)) {
    toPi({ type: 'extension_ui_response', id: r.id, cancelled: true });
    return;
  }
  const answer = (value: Record<string, unknown>) => toPi({ type: 'extension_ui_response', id: r.id, value: JSON.stringify(value) });
  const p = JSON.parse(String(r.placeholder));
  const signal = dialogs.signal;
  const cfg = init as Init;
  switch (r.title) {
    case DIALOG.gate: {
      if (closed) return answer(endingAnswer('tool_call'));
      const req = { call_id: String(p.call_id), tool: String(p.tool), input: p.input ?? {}, phase: 'pre', can_wait: true, cwd: String(p.cwd) };
      void peer.request('tool_call', req, { signal, onAbort: () => ({ verdict: 'deny', message: ABORTED }) }).then(answer);
      return;
    }
    case DIALOG.app: {
      if (closed) return answer(endingAnswer('app_tool'));
      const tool = cfg.app_tools.find((t: AppTool) => t.id === p.tool_id);
      const late = () => ({ ok: false, text: `Secure ADE did not answer this ${String(p.tool_id)} call within ${Math.round(APP_TOOL_WAIT_MS / 60000)} minutes, so it was given up. Try again later or continue without it.` });
      void peer.request('app_tool', { call_id: String(p.call_id), tool_id: String(p.tool_id), input: p.input ?? {} }, {
        signal, onAbort: () => ({ ok: false, text: ABORTED }), ...(tool?.slow ? {} : { waitMs: APP_TOOL_WAIT_MS, onTimeout: late }),
      }).then(answer);
      return;
    }
    case DIALOG.question: {
      if (closed) return answer(endingAnswer('question'));
      // A question waits for a person, as long as the core keeps it open (§3.6).
      const questions = questionViews(p.input.questions);
      void peer.request('question', { source: 'tool', questions }, { signal, onAbort: () => ({ declined: ABORTED }) }).then((a) => answer(questionResult(questions, a)));
      return;
    }
    case DIALOG.settle: {
      if (closed) return answer(endingAnswer('settle'));
      const lastText = textOf(st.last?.content);
      const req = {
        message_id: lastSent, continued, ...(lastText ? { last_text: lastText } : {}), background: [],
        ...(cfg.model.context_window ? { context_window: cfg.model.context_window } : {}), model: modelNow, ...(effortNow ? { effort: effortNow } : {}),
      };
      void peer.request('settle', req, { signal, onAbort: () => ({ continue: false }) }).then((a) => {
        continued = a.continue === true;
        answer(a);
      });
      return;
    }
  }
}

function onPiLine(line: string) {
  let r: PiRecord;
  try {
    r = JSON.parse(line);
  } catch {
    process.stderr.write(`pi wrote a line that is not JSON (${line.length} characters)\n`);
    return;
  }
  if (r.type === 'response') {
    const wait = typeof r.id === 'string' ? rpcWaits.get(r.id) : undefined;
    if (wait) {
      rpcWaits.delete(r.id);
      wait(r);
    }
    return;
  }
  if (r.type === 'extension_ui_request') return onDialog(r);
  if (r.type === 'agent_start' && runStarted === null) runStarted = Date.now();
  for (const ev of recordEvents(r, st)) emit(ev);
  if (r.type === 'agent_settled') settled(r.aborted === true);
}

/** The interrupt (§5.2): what the user queued is dropped (`clear_queue`), then `abort`, which pi answers once it is
 *  idle. pi gives up the dialogs it can and says nothing (E4); the settle dialog has no signal of its own (E8) and
 *  would hold pi's abort for ever, so once pi has the abort every dialog is withdrawn from the core and answered here
 *  (pi ignores an answer to a dialog it gave up). A second interrupt while this one runs gets the same answer (§3.4).
 *  The texts `clear_queue` returns are not given back: v2's receipt has no field for them (MR.3's finding 4). */
async function interrupt(): Promise<object> {
  await rpc({ type: 'clear_queue' });
  const idle = rpc({ type: 'abort' });
  dialogs.abort();
  dialogs = new AbortController();
  await idle;
  return { queued: 0, running: [] };
}

async function runCommand(m: Command): Promise<object | undefined> {
  if (!pi) throw new Error('not started');
  const cfg = init as Init;
  switch (m.op) {
    case 'interrupt':
      return (interrupting ??= interrupt().finally(() => (interrupting = null)));
    case 'set_effort':
      effortNow = m.effort ?? null;
      await rpc({ type: 'set_thinking_level', level: thinkingLevel(thinkingNow, effortNow) });
      return undefined;
    case 'set_thinking':
      thinkingNow = m.thinking === 'off' ? 'off' : 'adaptive';
      await rpc({ type: 'set_thinking_level', level: thinkingLevel(thinkingNow, effortNow) });
      return undefined;
    case 'set_model': {
      // Gateway mode: pi knows the models the bridge registered, the task's own (GATEWAY_NARROWED). Own login: any
      // model of the user's providers.
      const name = String(m.model);
      await rpc({ type: 'set_model', ...(cfg.auth.mode === 'gateway' ? { provider: PROVIDER, modelId: name } : ownModel(name)) });
      modelNow = name;
      return undefined;
    }
    case 'context': {
      const c = contextData(await rpc({ type: 'get_session_stats' }), modelNow);
      if (!c) throw new Error('pi does not know the context use yet');
      return c;
    }
    case 'compact':
      await rpc({ type: 'compact', ...(m.instructions ? { customInstructions: m.instructions } : {}) });
      return undefined;
    default:
      throw new Error(COMMAND_UNKNOWN);
  }
}

/** A file's text, or null when there is none. */
const readText = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

/** The lookups of pi's search for bash, run as pi runs them, on pi's own environment. */
function shellIo(env: Record<string, string>): ShellIo {
  const exists = (p: string) => {
    try {
      fs.accessSync(p);
      return true;
    } catch {
      return false;
    }
  };
  const run = (cmd: string, args: readonly string[]) => spawnSync(cmd, args, { encoding: 'utf8', env, timeout: LOOKUP_MS, windowsHide: true });
  return {
    exists,
    where: (exe) => {
      const r = run(WHERE, [exe]);
      const first = r.status === 0 ? r.stdout.trim().split(/\r?\n/)[0] : '';
      return first && exists(first) ? first : null;
    },
    gitShell: (git) => {
      const r = run(git, GIT_SHELL_ARGS);
      return r.status === 0 ? path.win32.normalize(r.stdout.trim()) : null;
    },
  };
}

/** The launch plan of `cfg` on this machine: the bash and the search programs pi will use, found as pi finds them on
 *  pi's own PATH and in the user's pi folders. */
function planOf(cfg: Init): Plan {
  const env = piEnv(cfg, '', process.env);
  const dirs = settingsDirs(process.env, cfg.auth.mode === 'own_login');
  const io = shellIo(env);
  const shellPath = userShellPath(dirs, readText, process.env.USERPROFILE as string);
  return launchPlan(cfg, findBash(shellPath, env, io), findSearch(dirs, io));
}

/** Starts pi for `cfg` and waits for its first answer (`get_state`). In gateway mode pi's folder is the task's own: the
 *  bash the adapter found goes into its settings, so pi runs the bash the doctor row names, and the search programs of
 *  the user's pi folders into its `bin` (`searchCopies`). */
async function startPi(cfg: Init, p: Plan): Promise<Record<string, unknown>> {
  const dir = path.join(cfg.runtime.state_dir, STATE_FILES.folder);
  fs.mkdirSync(dir, { recursive: true });
  if (cfg.auth.mode === 'gateway' && p.shell.bash) {
    const file = path.join(cfg.runtime.state_dir, SETTINGS_FILE);
    const now = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    fs.writeFileSync(file, JSON.stringify({ ...now, [SHELL_PATH_KEY]: p.shell.bash }, null, 2));
  }
  for (const c of searchCopies(p.search, cfg)) {
    fs.mkdirSync(path.dirname(c.to), { recursive: true });
    fs.copyFileSync(c.from, c.to, fs.constants.COPYFILE_FICLONE);
  }
  const system = path.join(dir, STATE_FILES.system);
  fs.writeFileSync(system, cfg.system_append);
  bridgeFile = path.join(dir, `${STATE_FILES.bridge}${randomBytes(8).toString('hex')}.json`);
  fs.writeFileSync(bridgeFile, JSON.stringify(bridgeSettings(cfg)));
  const how = piLaunch(cfg, { system }, p);
  const child = spawn(how.command, how.args, { cwd: how.cwd, env: piEnv(cfg, bridgeFile, process.env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  pi = child;
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (d: string) => {
    const said = scrub(d);
    piWords = (piWords + said).slice(-STDERR_CHARS);
    process.stderr.write(said);
  });
  child.stdin?.on('error', () => {});
  const failed = (words: string) => {
    if (ending) exit(0);
    out({ type: 'fatal', code: HOST.runtimeFailed, message: scrub(words) });
    exit(1);
  };
  child.on('error', (e) => failed(String(e.message)));
  child.on('exit', (code) => failed(piWords.trim() || `pi ended with code ${code}`));
  readLines(child.stdout as NodeJS.ReadableStream & { setEncoding(e: BufferEncoding): unknown }, onPiLine, () => {});
  return rpc({ type: 'get_state' });
}

/** The doctor's probe (§3.3, §5.2 "Probe"): pi's handshake without a prompt (`get_state`, `get_available_models`,
 *  `get_commands`), `ready` with what a session of this mode can do (a search tool with no program is off), its models,
 *  the account, the shell and search rows and what loaded, then the end. In own-login mode pi lists a provider's
 *  models only when its sign-in works, so a sign-in is a model to use (§5.2); how the user signed in is not pi's to say
 *  over RPC, so the account names no kind. */
async function probe(cfg: Init, p: Plan) {
  const own = cfg.auth.mode === 'own_login';
  try {
    const state = await startPi(cfg, p);
    const models = (await rpc({ type: 'get_available_models' })).models as PiModel[];
    await rpc({ type: 'get_commands' });
    out({
      type: 'ready', protocol: PROTOCOL, runtime: { id: cfg.runtime.id, version: cfg.runtime.version, session_id: String(state.sessionId) },
      caps: sessionCaps(p.tools, !own), models: models.map((m) => modelRow(m, own)), account: account(own, models.length > 0),
      checks: [shellRow(p.shell), searchRow(p.search)], isolation: { loads: p.loads },
    });
    await endPi();
    exit(0);
  } catch (e) {
    out({ type: 'fatal', code: HOST.runtimeFailed, message: scrub(String((e as Error).message)) });
    exit(1);
  }
}

async function run(cfg: Init, p: Plan) {
  const own = cfg.auth.mode === 'own_login';
  st = turnState(own);
  effortNow = cfg.controls.effort;
  thinkingNow = cfg.controls.thinking;
  modelNow = cfg.model.id;
  let state: Record<string, unknown>;
  try {
    state = await startPi(cfg, p);
  } catch (e) {
    out({ type: 'fatal', code: HOST.runtimeFailed, message: scrub(String((e as Error).message)) });
    exit(1);
  }
  const model = state.model as PiModel | undefined;
  const applied = appliedModel(model, cfg);
  out({
    type: 'ready', protocol: PROTOCOL, runtime: { id: cfg.runtime.id, version: cfg.runtime.version, session_id: String(state.sessionId) },
    caps: sessionCaps(p.tools, !own), models: model ? [modelRow(model, own)] : [], account: account(own, model !== undefined), applied: { controls: applied },
    checks: [shellRow(p.shell), searchRow(p.search)], isolation: { loads: p.loads },
  });
  if (applied === 'rejected') {
    // pi took another model, or none: the task ends before its first model request (§3.7).
    out({ type: 'fatal', code: HOST.settingsRejected, message: `pi selected ${model ? modelName(model.provider, model.id, true) : 'no model'}, not ${cfg.model.id}` });
    ending = true;
    pi?.kill();
    exit(1);
  }
  emit({ kind: 'session', session_id: String(state.sessionId), model: cfg.model.id, tools: p.tools, cwd: cfg.cwd, version: cfg.runtime.version });
  markStarted();
  await send(cfg.prompt.id, cfg.prompt.text, false);
}

/** Why the adapter cannot run `cfg`, or null: a restriction it cannot apply (§2.3: it says so instead of `ready`), or
 *  a gateway format pi does not speak. */
function refusal(cfg: Init, p: Plan): { code: string; message: string } | null {
  if (p.failed.length) return { code: HOST.restrictionFailed, message: `pi cannot switch off ${p.failed.join(', ')}` };
  if (cfg.auth.mode === 'gateway' && !FORMAT_API[cfg.auth.format]) return { code: HOST.badConfig, message: `pi does not speak the gateway format ${cfg.auth.format}` };
  return null;
}

/** One line from the core. A line that is not a message is never dropped in silence (GP-02): before `init` the task
 *  cannot start, so the adapter says so and ends; after it, the user is told and the adapter goes on. */
function onLine(line: string) {
  let m: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    m = JSON.parse(line);
  } catch {
    if (!init) {
      out({ type: 'fatal', code: HOST.badConfig, message: `the first line is not JSON (${line.length} characters)` });
      exit(1);
    }
    emit({ kind: 'error', code: HOST.runtimeError, message: `a line from the core is not JSON (${line.length} characters); it was skipped` });
    return;
  }
  if (!init) {
    if (m?.type !== 'init' || (m.mode !== 'task' && m.mode !== 'probe')) {
      out({ type: 'fatal', code: HOST.badConfig, message: 'the first line is not an init message' });
      exit(1);
    }
    if (m.protocol?.major !== PROTOCOL.major) {
      out({ type: 'fatal', code: HOST.protocolMajor, message: `this adapter speaks protocol ${PROTOCOL.major}, init names ${String(m.protocol?.major)}` });
      exit(1);
    }
    init = m as Init;
    hidden = secrets(init);
    const plan = planOf(init);
    const no = refusal(init, plan);
    if (no) {
      out({ type: 'fatal', ...no });
      exit(1);
    }
    void (init.mode === 'probe' ? probe(init, plan) : run(init, plan));
    return;
  }
  switch (m.type) {
    case 'reply':
      peer.reply(m);
      return;
    case 'command':
      peer.command(String(m.id), m.op === 'interrupt', () => runCommand(m as Command));
      return;
    case 'user_message':
      void send(String(m.id), String(m.text ?? ''), m.mode === 'steer');
      return;
    case 'stop':
      // End now: nothing more reaches the core, pi is ended, the core's Job ends what is left.
      finish();
      ending = true;
      pi?.kill();
      exit(0);
  }
}

if (import.meta.main) {
  // Anything a library prints must not corrupt the protocol stream.
  console.log = (...a: unknown[]) => process.stderr.write(a.map(String).join(' ') + '\n');
  console.info = console.log;
  readLines(process.stdin, onLine, () => {
    // The core closed the input: what pi still asks is answered here, pi finishes and ends, then the adapter.
    finish();
    void endPi().then(() => exit(0));
  });
}
