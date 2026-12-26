// The agent runtimes as the window shows them (docs/runtime-spec.md §8.2 to §8.9): the Agents page's
// rows and their pills, the doctor's rows, what loads, the capabilities and the coverage strip, the
// install sheet's facts and steps, the first-run card, which of a task's controls its runtime offers,
// and the choice of a runtime (the picker, where a choice came from, what a stage or a role needs).
// Pure: no React, no DOM, no core call, so Node's tests load it directly (`src/agents.tsx` is taken,
// F24). It returns catalog keys, descriptors and data, never a sentence, and formats no number.
import type {
  ActionClass, CheckRow, CheckState, ChoiceSource, Coverage, Effort, Found, InstallMethod, InstallState, Msg, RegText, RuntimeCaps, RuntimeChoice,
  RuntimeStatus,
} from './api';
import { ACTION_CLASSES } from './call.ts';
import { EFFORTS, type UsageCaps } from './controls.ts';
import { CATALOGS, SOURCE } from './i18n/locales.ts';
import type { LocaleId, Txt, UiKey } from './i18n/types';
import { own } from './own.ts';

/** A name or a label as the window draws it: a catalog key, or data shown as written (guarded). */
export type Label = { k: UiKey } | { data: string };

/** Whether the catalogs have a key. A key the registry names and the catalogs lack is shown as written. */
export const hasKey = (k: string): boolean => CATALOGS[SOURCE].has(k);

/** A text of the registry in the language shown: a catalog key, or an entry's own words (that
 *  language's, else English, else the first it has). */
export function regLabel(t: RegText, locale: LocaleId): Label {
  if ('key' in t) return hasKey(t.key) ? { k: t.key as UiKey } : { data: t.key };
  if (typeof t.data === 'string') return { data: t.data };
  return { data: own(t.data, locale) ?? own(t.data, 'en') ?? Object.values(t.data)[0] ?? '' };
}

/** The runtime's name for menus, lists and headers (D20: Claude Code's runtime is 「Claude Agent」). */
export const nameLabel = (s: Pick<RuntimeStatus, 'name'>, locale: LocaleId): Label => regLabel(s.name, locale);

/** The program the user installs, where the catalogs name it apart from the runtime
 *  (`runtime.<id>.product`, Q4 b): the install card, the install sheet and the doctor's sentences.
 *  Elsewhere the runtime's name. */
export function productLabel(s: Pick<RuntimeStatus, 'id' | 'name'>, locale: LocaleId): Label {
  const k = `runtime.${s.id}.product`;
  return hasKey(k) ? { k: k as UiKey } : nameLabel(s, locale);
}

/** A core message whose `runtime` argument (a registry id) is given as the name to say instead. */
export function withRuntimeName(m: Msg, name: string): Msg {
  return m.args && Object.hasOwn(m.args, 'runtime') ? { ...m, args: { ...m.args, runtime: name } } : m;
}

/** The program in use, if detection found one. */
export const chosenOf = (s: Pick<RuntimeStatus, 'candidates' | 'chosen'>): Found | null => (s.chosen == null ? null : s.candidates[s.chosen] ?? null);

// ------------------------------------------------------------------------------------------ the list

/** What a runtime needs before it can run a task, where one action gives it (§8.7 「每个都给一个办法」):
 *  install it properly (npm left a placeholder), update it, sign in, or add a model service. */
export type Fix = 'install' | 'update' | 'signin' | 'service';

/** The code of a sign-in row of a runtime that is not signed in (Appendix A). */
const SIGNED_OUT = 'runtime.not_signed_in';
/** A failing row's code and the fix it calls for. */
const FIX_OF_CODE: Readonly<Record<string, Fix>> = {
  'runtime.npm_placeholder': 'install', 'runtime.version_low': 'update', [SIGNED_OUT]: 'signin', 'runtime.no_service': 'signin',
};
/** When two rows fail, the fix that comes first. */
const FIX_ORDER: readonly Fix[] = ['install', 'update', 'signin'];

/** The one fix for an installed runtime that is not ready; null when it is ready, or when what failed
 *  has no fix here (the row says why). A sign-in row is fixed by the runtime's own sign-in where it
 *  has one, else by a model service of the app (Claude Code under Q1 "no"). */
export function fixOf(s: RuntimeStatus): Fix | null {
  if (s.ready) return null;
  if (!chosenOf(s)) return s.installable ? 'install' : null;
  const fails = s.checks.filter((c) => c.state === 'fail');
  const wanted = new Set(fails.map((c) => (c.msg ? own(FIX_OF_CODE, c.msg.code) : undefined)));
  const fix = FIX_ORDER.find((f) => wanted.has(f)) ?? null;
  if (fix === 'install') return s.installable ? 'install' : null;
  if (fix === 'update') return s.update ? 'update' : null;
  // a sign-in row: the runtime's own sign-in where the app can run it, else a model service of the app where the runtime takes
  // one (Claude Code under Q1 "no"); an own-login-only runtime whose entry has no sign-in command (Gemini CLI) has no fix here
  if (fix === 'signin') return s.login && s.auth.some((a) => a.mode === 'own_login') ? 'signin' : s.auth.some((a) => a.mode === 'gateway') ? 'service' : null;
  return null;
}

/** The pills of the Agents list (§8.6). `service` is WR1's: a runtime that runs on the app's model
 *  services only, with none it can use, would otherwise read 「需要登录」 for a sign-in it does not offer. */
export type Pill = 'ready' | 'untested' | 'signin' | 'service' | 'update' | 'missing' | 'error';
export const PILLS: Readonly<Record<Pill, { key: UiKey; tone: 'ok' | 'info' | 'attn' | 'block' | 'mute' }>> = {
  ready: { key: 'agents.status.ready', tone: 'ok' },
  // "newer than tested" is a quiet state (D30)
  untested: { key: 'agents.status.untested', tone: 'info' },
  signin: { key: 'agents.status.signin', tone: 'attn' },
  service: { key: 'agents.status.service', tone: 'attn' },
  update: { key: 'agents.status.update', tone: 'attn' },
  missing: { key: 'agents.status.missing', tone: 'mute' },
  error: { key: 'agents.status.error', tone: 'block' },
};

export function pillOf(s: RuntimeStatus): Pill {
  if (!chosenOf(s)) return 'missing';
  if (s.ready) return s.checks.some((c) => c.state === 'warn' && c.msg?.code === 'runtime.version_untested') ? 'untested' : 'ready';
  const fix = fixOf(s);
  if (fix) return fix === 'update' ? 'update' : fix === 'signin' ? 'signin' : fix === 'service' ? 'service' : 'error';
  // signed out with no fix the app can run (an own-login-only entry without a sign-in command): it still needs signing in
  return s.checks.some((c) => c.state === 'fail' && c.msg?.code === SIGNED_OUT) ? 'signin' : 'error';
}
/** The pill everywhere but the Agents list and detail (D11, D30, §6, §8.2): a version newer than the tested ones is a quiet
 *  state that only the Agents page notes, so the picker, the status bar and the first-run card say such a runtime is ready
 *  (a native Claude Code updates itself, W32: anything louder would stay on for good). */
export const quietPill = (s: RuntimeStatus): Pill => { const p = pillOf(s); return p === 'untested' ? 'ready' : p; };

/** Why a runtime is not ready, in one line: its first failing row's message. */
export const reasonOf = (s: RuntimeStatus): Msg | null => s.checks.find((c) => c.state === 'fail')?.msg ?? null;

/** One row of the Agents list: in registry order, as the core sends them (§4.3). */
export type RuntimeRow = { id: string; pill: Pill; version: string | null; isDefault: boolean; modified: boolean };
export const runtimeRows = (list: readonly RuntimeStatus[], defaultId: string | null): RuntimeRow[] =>
  list.map((s) => ({ id: s.id, pill: pillOf(s), version: chosenOf(s)?.version ?? null, isDefault: s.id === defaultId, modified: s.modified }));

/** The runtime a task runs on when nothing names one: the app default, else the first ready one in
 *  registry order (D18). A default that is not ready stays the default: it refuses with its reason. */
export const defaultRuntime = (list: readonly RuntimeStatus[], defaultId: string | null): RuntimeStatus | null =>
  list.find((s) => s.id === defaultId) ?? list.find((s) => s.ready) ?? null;

/** Where the program came from (§8.6): a known install source, or a user entry's word as written. */
export const SOURCE_KEYS: Readonly<Record<string, UiKey>> = {
  native: 'agents.source.native', winget: 'agents.source.winget', npm: 'agents.source.npm', managed: 'agents.source.managed', path: 'agents.source.path', chosen: 'agents.source.chosen',
};
export const sourceTxt = (source: string): Txt => {
  const k = own(SOURCE_KEYS, source);
  return k ? ({ k } as Txt) : { k: 'agents.source.other', p: { name: source } };
};

/** The header's facts (§8.6): the version, the range, the tested versions (joined by `list`, the
 *  language's list), the source. */
export function versionFacts(s: RuntimeStatus, list: (xs: readonly string[]) => string): Txt[] {
  const f = chosenOf(s);
  const out: Txt[] = [];
  if (f?.version) out.push({ k: 'agents.version', p: { version: f.version } });
  if (s.compat.range) out.push({ k: 'agents.range', p: { range: s.compat.range } });
  if (s.compat.tested.length) out.push({ k: 'agents.tested', p: { versions: list(s.compat.tested) } });
  if (f) out.push(sourceTxt(f.source));
  return out;
}

// ----------------------------------------------------------------------------------------- the doctor

/** The doctor's own checks and their labels (§11.2). */
export const DOCTOR_LABEL: Readonly<Record<string, UiKey>> = {
  found: 'doctor.found', version: 'doctor.version', launch: 'doctor.launch', handshake: 'doctor.handshake', spend: 'doctor.spend', sign_in: 'doctor.sign_in', models: 'doctor.models',
};
/** The line an adapter's own row says, by its id and state, where the catalogs have one; `evidence`
 *  names the parameter that gets the row's evidence (§5.2: pi's shell row). */
export const ROW_LINES: Readonly<Record<string, Partial<Record<CheckState, { key: UiKey; evidence?: string }>>>> = {
  shell: { pass: { key: 'doctor.check.shell.found', evidence: 'path' }, warn: { key: 'doctor.check.shell.powershell' } },
  // pi's search programs (MR.7): the paths found, or those looked at, are the row's evidence, one a line
  search: { pass: { key: 'doctor.check.search.found' }, warn: { key: 'doctor.check.search.missing' } },
};
export const STATE_KEYS: Readonly<Record<CheckState, UiKey>> = { pass: 'doctor.state.pass', warn: 'doctor.state.warn', fail: 'doctor.state.fail', skip: 'doctor.state.skip' };

export type DoctorRow = { id: string; state: CheckState; label: Label; msg: Msg | null; line: Txt | null; evidence: string | null; fix: string | null };

function rowLabel(c: CheckRow, locale: LocaleId): Label {
  const k = own(DOCTOR_LABEL, c.id);
  if (k) return { k };
  if (c.label) return regLabel(c.label, locale);
  return hasKey(`doctor.check.${c.id}`) ? { k: `doctor.check.${c.id}` as UiKey } : { data: c.id };
}

/** The doctor's checklist (§8.6): its rows in the core's order, the spend row only when it failed
 *  (§11.2), and the summary's counts: rows that passed or passed with a note, of those that ran. */
/** The doctor's rows, how many of those that ran passed (a warning passes), and the summary's tone:
 *  its worst row, so a warning is seen before its row is read. */
export function doctorRows(s: RuntimeStatus, locale: LocaleId): { rows: DoctorRow[]; passed: number; total: number; worst: 'pass' | 'warn' | 'fail' } {
  const rows = s.checks.filter((c) => c.id !== 'spend' || c.state === 'fail').map((c): DoctorRow => {
    const ln = own(ROW_LINES, c.id)?.[c.state];
    const line = ln ? ({ k: ln.key, ...(ln.evidence ? { p: { [ln.evidence]: c.evidence ?? '' } } : {}) } as Txt) : null;
    return { id: c.id, state: c.state, label: rowLabel(c, locale), msg: c.msg, line, evidence: c.evidence, fix: c.fix ?? null };
  });
  const ran = rows.filter((r) => r.state !== 'skip');
  const worst = ran.some((r) => r.state === 'fail') ? 'fail' : ran.some((r) => r.state === 'warn') ? 'warn' : 'pass';
  return { rows, passed: ran.filter((r) => r.state === 'pass' || r.state === 'warn').length, total: ran.length, worst };
}

/** The probe has not run for the program in use (no handshake row): the page asks for it when it
 *  shows the runtime (D25), one runtime at a time. */
export const needsProbe = (s: RuntimeStatus): boolean => !!chosenOf(s) && !s.checks.some((c) => c.id === 'handshake');

/** The facts a row's evidence can hold, in the order they are said: the probe's, as the core writes them in compact
 *  JSON (lib.rs `probe_adapter`, `handshake_rows`): `{ms}` when the adapter started, `{ms, version, models, account:
 *  {signed_in, kind}}` when it answered, `{task}` when a task's own start was the answer, `{model_requests}` when the
 *  probe spent, `{major}` when the adapter speaks another protocol major. */
export const EVIDENCE_FACTS = ['version', 'ms', 'models', 'account', 'task', 'model_requests', 'major'] as const;
/** The kinds of account a handshake reports (host protocol 2.0 `ready.account.kind`); any other reads as unknown. */
export const ACCOUNT_KEYS: Readonly<Record<string, UiKey>> = {
  api_key: 'doctor.evidence.account.api_key', subscription: 'doctor.evidence.account.subscription', oauth: 'doctor.evidence.account.oauth', unknown: 'doctor.evidence.account.unknown',
};

/** What a row saw (§11.2 `evidence`, §8.6 "the version output, the handshake time, the models found, the reason"):
 *  words as written (a path, a version's output, a runtime's own words on why it did not start), or the probe's facts
 *  (`EVIDENCE_FACTS`), each said from the catalogs with its value as data. A fact the window does not know, or one
 *  whose value is not of its kind, is said as its name and its value. `list` joins a list and `elapsed` says a time in
 *  the language shown (the view's `fmt`). */
export function evidenceView(evidence: string, f: { list: (xs: readonly string[]) => string; elapsed: (ms: number) => string }): { text: string } | { facts: Txt[] } {
  let v: unknown = null;
  // a runtime's own words may start with a brace too: only a JSON object is read as facts
  if (evidence.startsWith('{')) { try { v = JSON.parse(evidence); } catch { v = null; } }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { text: evidence };
  const o = v as Record<string, unknown>;
  const other = (name: string, x: unknown): Txt => ({ k: 'doctor.evidence.other', p: { name, value: typeof x === 'string' ? x : JSON.stringify(x) } });
  const fact = (k: string, x: unknown): Txt | null => {
    switch (k) {
      case 'version': return typeof x === 'string' ? { k: 'agents.version', p: { version: x } } : null;
      case 'ms': return typeof x === 'number' ? { k: 'doctor.evidence.ms', p: { time: f.elapsed(x) } } : null;
      case 'models': {
        if (!Array.isArray(x)) return null;
        const ids = x.filter((m): m is string => typeof m === 'string');
        return { k: 'doctor.evidence.models', p: { n: ids.length, models: f.list(ids) } };
      }
      case 'account': {
        if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
        const a = x as Record<string, unknown>;
        if (a.signed_in === false) return { k: 'doctor.evidence.signed_out' };
        return { k: (typeof a.kind === 'string' ? own(ACCOUNT_KEYS, a.kind) : undefined) ?? ACCOUNT_KEYS.unknown } as Txt;
      }
      case 'task': return typeof x === 'string' ? { k: 'doctor.evidence.task', p: { task: x } } : null;
      case 'model_requests': return typeof x === 'number' ? { k: 'doctor.evidence.requests', p: { n: x } } : null;
      case 'major': return typeof x === 'number' ? { k: 'doctor.evidence.major', p: { major: x } } : null;
      default: return null;
    }
  };
  const known: readonly string[] = EVIDENCE_FACTS;
  // a handshake that lists no models says nothing of them: in gateway mode the models are the app's services', which the
  // models row names (the real probes of pi and OpenCode list none; the runtime check), and an own sign-in with none fails
  // that row with its reason
  const said = (k: string) => o[k] != null && !(k === 'models' && Array.isArray(o[k]) && (o[k] as unknown[]).length === 0);
  const keys = [...known.filter((k) => Object.hasOwn(o, k) && said(k)), ...Object.keys(o).filter((k) => !known.includes(k) && said(k))];
  return { facts: keys.map((k) => fact(k, o[k]) ?? other(k, o[k])) };
}

// ------------------------------------------------------------------------------- sign-in, what loads

export const AUTH_KEYS: Readonly<Record<string, UiKey>> = { gateway: 'agent.auth.gateway', own_login: 'agent.auth.own_login' };
export const authLabel = (mode: string): Label => { const k = own(AUTH_KEYS, mode); return k ? { k } : { data: mode }; };

/** A part of the configuration by its §4.2 name; one the catalogs lack is shown as written (§8.6). */
export const partLabel = (part: string): Label => (hasKey(`isolation.part.${part}`) ? { k: `isolation.part.${part}` as UiKey } : { data: part });

/** What loads here, per auth mode (§8.6): the parts that load and those of this runtime that do not,
 *  each joined into one sentence by the view (`agents.isolation.some`, `agents.isolation.none`). */
export const isolationLines = (s: RuntimeStatus): { mode: string; loads: Label[]; skips: Label[] }[] =>
  s.isolation.map((v) => ({ mode: v.mode, loads: v.loads.map(partLabel), skips: v.skips.map(partLabel) }));

// ------------------------------------------------------------------------ capabilities and coverage

/** The classes of the action vocabulary, in §1.1's order (src/call.ts holds the list): one coverage cell each. */
export const CLASSES: readonly ActionClass[] = ACTION_CLASSES;
export const COVERAGES: readonly Coverage[] = ['pre', 'contained', 'ask', 'observe', 'off'];
export const CELL_KEYS: Readonly<Record<Coverage, UiKey>> = {
  pre: 'coverage.cell.pre', contained: 'coverage.cell.contained', ask: 'coverage.cell.ask', observe: 'coverage.cell.observe', off: 'coverage.cell.off',
};
/** A class's name on a cell (`action.<class>.label`). */
export const classKey = (c: ActionClass): UiKey => `action.${c}.label` as UiKey;

/** A class's level: its own, or the level for the rest (`*`). A level the window does not know (a newer
 *  core's), or none, reads as the least, `observe` (§3.2). */
function levelOf(c: RuntimeCaps, cls: ActionClass): Coverage {
  const cov = c.gate?.coverage ?? {};
  const v = own(cov, cls) ?? own(cov, '*');
  return v && (COVERAGES as readonly string[]).includes(v) ? (v as Coverage) : 'observe';
}
/** One cell per class (§8.6), at its level. */
export const coverageCells = (c: RuntimeCaps): { cls: ActionClass; level: Coverage }[] => CLASSES.map((cls) => ({ cls, level: levelOf(c, cls) }));
/** Every call either reaches the app first, or cannot occur here (§2.3): 「每次调用都先问」. */
export const coverageFull = (cells: readonly { level: Coverage }[]): boolean => cells.every((x) => x.level === 'pre' || x.level === 'off');

export type CapValue = 'native' | 'emulated' | 'none';
export const CAP_VALUE_KEYS: Readonly<Record<CapValue, UiKey>> = { native: 'caps.native', emulated: 'caps.emulated', none: 'caps.none' };
const has = (b: boolean | undefined): CapValue => (b ? 'native' : 'none');
const is = (v: string | undefined, not: string): CapValue => (v && v !== not ? 'native' : 'none');

/** The capabilities grid (§8.6, Appendix B), in the appendix's order; unsupported ones are greyed.
 *  Questions through the app's own tool are 「由本应用补上」. Effort and thinking that are one knob
 *  (pi) are one row. */
export function capsGrid(c: RuntimeCaps): { id: string; key: UiKey; value: CapValue }[] {
  const q = c.questions ?? [];
  const rows: [string, CapValue][] = [
    ['settle', is(c.settle?.kind, 'none')],
    ['questions', q.includes('native') ? 'native' : q.length ? 'emulated' : 'none'],
    ['sub_agents', has(c.sub_agents?.supported)],
    ['background', has(c.background?.supported)],
    ['workflows', has(c.workflows?.supported)],
    ['effort', has(!!c.effort?.levels?.length)],
    c.thinking?.coupled ? ['thinking_coupled', 'native'] : ['thinking_off', has(c.thinking?.off)],
    ['fast', has(c.fast?.supported)],
    ['interrupt', has(!!c.interrupt)],
    ['steer', has(c.busy_message === 'steer')],
    ['model_switch', is(c.model_switch, 'none')],
    ['context', has(c.context?.report)],
    ['compaction', has(c.context?.compaction === 'control')],
    ['usage', has(c.usage?.per_response || c.usage?.totals)],
    ['quota', has(c.usage?.quota)],
    ['app_tools', is(c.app_tools?.via, 'none')],
    ['streaming', has(c.streaming_text)],
    ['plan', is(c.plan_updates, 'none')],
  ];
  return rows.map(([id, value]) => ({ id, key: `caps.${id}` as UiKey, value }));
}

// ------------------------------------------------------------------- a task's controls by capability

/** Which of a task's controls its runtime offers (§2.4), before the model and the role narrow them as they do
 *  today (step 5): the effort levels the runtime takes; a thinking-off control, or instead an "off" level at the
 *  bottom of effort's where thinking and effort are one knob (`thinking.coupled`, pi; never both); the web switch
 *  (a web class not `off` here); fast mode; ultracode (workflows); the question card; the interrupt note's
 *  still-queued and still-running counts (`receipt`); the model switch; the context ring and its 「立即压缩」; the
 *  background tray and its stop button; the plain-text hint for "/" and "@". The interrupt is always offered. `startOnly`:
 *  the controls it takes only before the task's first prompt (C6), which the dock holds once the task runs. */
export type CapsView = Readonly<{
  efforts: readonly Effort[]; thinkingOff: boolean; effortOff: boolean; web: boolean; fast: boolean; workflows: boolean; questions: boolean;
  receipt: boolean; modelSwitch: boolean; context: boolean; compact: boolean; tray: boolean; trayStop: boolean; plainHint: boolean;
  startOnly: readonly StartOnlyOp[];
}>;
/** The controls a runtime may take only before a task's first prompt (§2.4, C6; caps.rs `START_ONLY`), each said so by its
 *  record's `<op>.start_only` (OpenCode 2.6.7's effort): the start sets them, the core refuses a change once the task runs
 *  (`task.ctl.not_offered`). */
export type StartOnlyOp = 'effort' | 'thinking' | 'fast';
export const START_ONLY_OPS: readonly StartOnlyOp[] = ['effort', 'thinking', 'fast'];
/** Why the dock holds such a control, by its op (the sentence names the runtime). Thinking has no control of its own in the
 *  dock: the one knob's 「关闭思考」 already says it is set at the start (`ctl.effort.off.start_only`). */
export const START_ONLY_KEYS: Readonly<Record<Exclude<StartOnlyOp, 'thinking'>, UiKey>> = { effort: 'ctl.effort.start_only', fast: 'ctl.fast.start_only' };
/** The controls the window offers today (step 5), which a task without runtime capabilities keeps: one of a core
 *  before MR.5, or stored before it. 「立即压缩」 is not one of them. */
export const TODAY_CONTROLS: CapsView = {
  efforts: EFFORTS, thinkingOff: true, effortOff: false, web: true, fast: true, workflows: true, questions: true,
  receipt: true, modelSwitch: true, context: true, compact: false, tray: true, trayStop: true, plainHint: true, startOnly: [],
};
/** A task's controls by its runtime's effective capabilities (`TaskInfo.runtime_caps`, §2.4): a field the window
 *  does not know is not read (D5), a missing one is not supported (§2.2), an effort level it does not know is left
 *  out. Without capabilities, today's controls. */
export function capsView(c: RuntimeCaps | null | undefined): CapsView {
  if (!c) return TODAY_CONTROLS;
  const off = !!c.thinking?.off, coupled = !!c.thinking?.coupled, report = !!c.context?.report, tray = !!c.background?.supported;
  return {
    efforts: EFFORTS.filter((l) => c.effort?.levels?.includes(l)),
    thinkingOff: off && !coupled,
    effortOff: off && coupled,
    web: levelOf(c, 'web_fetch') !== 'off' || levelOf(c, 'web_search') !== 'off',
    fast: !!c.fast?.supported,
    workflows: !!c.workflows?.supported,
    questions: !!c.questions?.length,
    receipt: c.interrupt === 'receipt',
    modelSwitch: !!c.model_switch && c.model_switch !== 'none',
    context: report,
    // 「立即压缩」 is in the ring's popover
    compact: report && c.context?.compaction === 'control',
    tray,
    trayStop: tray && !!c.background?.stoppable,
    plainHint: !!c.slash_commands,
    startOnly: START_ONLY_OPS.filter((op) => c[op]?.start_only === true),
  };
}

/** What besides the runtime decides whether a control is on the composer's bar (step 5), which a switch of runtime does
 *  not change: the model has a choice of thinking (it can be turned off), the role allows ultracode (or it was turned on
 *  here), the role and the plan's phase allow the web. */
export type ComposerContext = { thinkingChoice: boolean; ultracode: boolean; web: boolean };
/** Whether a control is on the composer's bar (§2.4), by the name a note says it with: the effort chip (levels, or the
 *  one knob's "off"); thinking, a control of its own or effort's lowest level (pi's one knob, so a switch to it takes
 *  nothing away); fast mode; ultracode; the web switch. */
export const COMPOSER_CONTROLS: readonly { key: UiKey; on: (v: CapsView, c: ComposerContext) => boolean }[] = [
  { key: 'ctl.effort.label', on: (v) => v.efforts.length > 0 || v.effortOff },
  { key: 'ctl.thinking.label', on: (v, c) => c.thinkingChoice && (v.thinkingOff || v.effortOff) },
  { key: 'ctl.fast.label', on: (v) => v.fast },
  { key: 'ctl.ultracode.chip', on: (v, c) => c.ultracode && v.workflows },
  { key: 'ctl.web.label', on: (v, c) => c.web && v.web },
];
/** The controls a switch of runtime takes off the bar (§8.2 "Switching"): those on it for the runtime before and not for
 *  the new one, by their names, for the line `agent.switch.dropped`. A control that was not on the bar is not named.
 *  The user's choices stay, and come back where a later runtime has the control. */
export const switchDropped = (from: CapsView, to: CapsView, c: ComposerContext): UiKey[] =>
  COMPOSER_CONTROLS.filter((x) => x.on(from, c) && !x.on(to, c)).map((x) => x.key);
/** How long the line under the bar says what a switch took away (§8.2: "for 4 s"), in ms. */
export const SWITCH_NOTE_MS = 4000;

// ----------------------------------------------------------- coverage before a task starts and while it runs

/** The levels that meet a restriction (§2.3, caps.rs `RESTRICTED`): every call reaches the app first, the runtime itself
 *  refuses every one, or the class cannot occur. */
export const RESTRICTED: readonly Coverage[] = ['pre', 'contained', 'off'];
/** The agent runs some calls without asking the app first (the badge 「有些调用不先问」, §2.3, §8.2): a class at `ask`
 *  or `observe`. A contained class's calls are refused by the runtime itself; an `off` one's cannot occur. */
export const runsUnasked = (cells: readonly { level: Coverage }[]): boolean => cells.some((x) => x.level === 'ask' || x.level === 'observe');

/** The restrictions of a plain task the gate must hold (§2.3): a read-only role or phase, shell off, web off. */
export type Restrictions = { readOnly: boolean; shellOff: boolean; webOff: boolean };
/** What each restriction needs of the runtime's gate (§2.3 `needs_control`, caps.rs): its classes, and whether a runtime
 *  that cannot meet them may not run the task (`hard`: `runtime.coverage_short`) or runs it with the badge
 *  「这个 agent 可能会上网」 (web off on a plain task, Q10). A pipeline stage's needs are the core's (§2.3). */
export const NEEDS: readonly { when: keyof Restrictions; classes: readonly ActionClass[]; hard: boolean }[] = [
  { when: 'readOnly', classes: ['write', 'edit'], hard: true },
  { when: 'shellOff', classes: ['run_command'], hard: true },
  { when: 'webOff', classes: ['web_fetch', 'web_search'], hard: false },
];
/** The classes of a plain task's restrictions its runtime cannot meet (caps.rs `plan`, then `unmet`): `hard` ones refuse
 *  the task, `soft` ones run it with a badge. Before the task starts (`caps`: the runtime's status) a class is met at a
 *  level that meets it, or where the adapter can switch it off or have the runtime refuse it, which the core then asks
 *  for (`init.restrictions`); a running task's record has them applied (`applied`), so its levels alone count. Without
 *  capabilities (a core that sends none), today's: every class at `pre`. */
export function coverageShort(caps: RuntimeCaps | null | undefined, r: Restrictions, applied = false): { hard: ActionClass[]; soft: ActionClass[] } {
  const out = { hard: [] as ActionClass[], soft: [] as ActionClass[] };
  if (!caps) return out;
  const can = (field: 'switch_off' | 'contain', cls: ActionClass) => !applied && !!caps.gate?.[field]?.includes(cls);
  for (const n of NEEDS.filter((x) => r[x.when])) {
    for (const cls of n.classes) {
      if (RESTRICTED.includes(levelOf(caps, cls)) || can('switch_off', cls) || can('contain', cls)) continue;
      (n.hard ? out.hard : out.soft).push(cls);
    }
  }
  return out;
}

/** The words for a task's runtime where its program is meant (the version on the session's line, the label over the
 *  program's own words, Q4 b): the program's name (`runtime.<id>.product`), else the runtime's, else its id as written. */
export function programLabel(id: string): Label {
  for (const k of [`runtime.${id}.product`, `runtime.${id}.name`]) if (hasKey(k)) return { k: k as UiKey };
  return { data: id };
}
/** The runtime of a task the core sends without one (a core before MR.6): every task runs on Claude Code until a task
 *  names its runtime, and a record that names none is Claude Code's (D27). */
export const UNNAMED_RUNTIME = 'claude-code';

// ------------------------------------------------------------------------ the choice of a runtime (§8.2, §8.3)

/** The choice of a runtime (§8.3; MR.6 `runtimes::Choice` and `Source`, typed in src/api.ts): the core resolves it at
 *  `create_task` and when a stage starts; the window says the result and where it came from. */
export type { ChoiceSource, RuntimeChoice };
export const CHOICE_SOURCE_KEYS: Readonly<Record<ChoiceSource, UiKey>> = {
  task: 'agent.source.task', lane: 'agent.source.lane', stage: 'agent.source.stage', role: 'agent.source.role', project: 'agent.source.project',
  app: 'agent.source.app', first_ready: 'agent.source.first_ready',
};
/** The source in words; a role's says the role's name. */
export const choiceSourceTxt = (s: ChoiceSource, role: string): Txt => (s === 'role' ? { k: 'agent.source.role', p: { role } } : ({ k: CHOICE_SOURCE_KEYS[s] } as Txt));
/** The fields MR.6 adds (§8.3, §10.3), as src/api.ts types them on Role, Project, StageReq, LaneReq, StageSpec, TaskInfo and
 *  Attempt: what the rules below read of each. */
export type WithChoice = { runtime?: RuntimeChoice | null };
export type AttemptRuntime = { runtime?: string; runtime_version?: string | null };

/** The levels of a choice, in the order they are asked (§8.3 step 1): the first that names a runtime decides it. */
export type ChoiceLevels = readonly (readonly [ChoiceSource, RuntimeChoice | null | undefined])[];

/** The auth mode a choice runs in (§8.3 step 2): the one it names, else the first of the entry's order that is ready, else
 *  the first (whose readiness the refusal then says). `RuntimeStatus.auth` keeps the entry's order. */
export const authOf = (s: Pick<RuntimeStatus, 'auth'>, named: string | null | undefined): string => named ?? s.auth.find((a) => a.ready)?.mode ?? s.auth[0].mode;

/** The reason a mode that is not ready gives (Appendix A): no sign-in of its own, or no model service of the app. */
export const MODE_NOT_READY: Readonly<Record<string, string>> = { own_login: 'runtime.not_signed_in', gateway: 'runtime.no_service' };

/** Why a task cannot start on a runtime in a mode, as far as the window knows (the core checks again at the start): the
 *  runtime's own reason when it is not ready (its first failing row), else its mode's; null when it can. */
export function notReady(s: RuntimeStatus, auth: string): Msg | null {
  if (!s.ready) return reasonOf(s) ?? { code: 'runtime.chosen_not_ready', args: { runtime: s.id } };
  if (s.auth.some((a) => a.mode === auth && a.ready)) return null;
  return { code: own(MODE_NOT_READY, auth) ?? 'runtime.chosen_not_ready', args: { runtime: s.id } };
}

/** The runtime a choice resolves to (§8.3; MR.6 `runtimes::resolve`): the first level that names one decides, and that one
 *  must be ready in its mode, or the task does not start, with its reason (D18: nothing falls through to another
 *  runtime); only when no level names one, the first runtime in registry order that is ready in some mode. `s` is null
 *  when the choice names a runtime the registry lacks, or when none is named and none is ready. */
export type Resolution = { id: string | null; s: RuntimeStatus | null; auth: string | null; source: ChoiceSource; refused: Msg | null };
export function resolveChoice(levels: ChoiceLevels, list: readonly RuntimeStatus[]): Resolution {
  for (const [source, c] of levels) {
    if (!c) continue;
    const s = list.find((x) => x.id === c.id) ?? null;
    if (!s) return { id: c.id, s, auth: c.auth ?? null, source, refused: { code: 'runtime.not_found', args: { runtime: c.id } } };
    const auth = authOf(s, c.auth);
    return { id: s.id, s, auth, source, refused: notReady(s, auth) };
  }
  const s = list.find((x) => x.ready && x.auth.some((a) => a.ready)) ?? null;
  return s ? { id: s.id, s, auth: authOf(s, null), source: 'first_ready', refused: null } : { id: null, s, auth: null, source: 'first_ready', refused: { code: 'runtime.none_ready' } };
}

// --------------------------------------------------- own login: its models and the spend limit (§7.2 to §7.4, §8.4)

/** What a task in a mode can do (MR.7 runtimes.rs `AuthState.caps`: pi's gateway sessions report no model switch, its own
 *  login's do): that mode's record where the core sends one, else the runtime's. */
export const modeCaps = (s: Pick<RuntimeStatus, 'auth' | 'caps'>, mode: string): RuntimeCaps | null =>
  s.auth.find((a) => a.mode === mode)?.caps ?? s.caps;

/** The kind of account of a sign-in on a plan (runtimes.rs `ACCOUNT_SUBSCRIPTION`, §3.7 `ready.account.kind`). */
export const PLAN_ACCOUNT = 'subscription';
/** The `usage.cost` of a runtime that reports none (caps.rs `NONE`, §2.1). */
export const NO_COST = 'none';
/** The kind of account the runtime's own sign-in uses, as far as the doctor's rows say (§11.2; runtimes.rs `rows`): the
 *  sign-in row's evidence when the rows are about own login, the mode a task takes by default (`rows_mode`, `authOf`);
 *  null when they are about another mode, or no probe said. */
export function ownAccountKind(s: RuntimeStatus): string | null {
  if (authOf(s, null) !== 'own_login') return null;
  return s.checks.find((c) => c.id === 'sign_in' && c.state === 'pass')?.evidence ?? null;
}

/** What a task's spend limit is measured against, and whether it may stand, by the mode the task runs in (§7.3, §7.4;
 *  lib.rs `meter_start`, which `create_task` and `preview_task` apply): in gateway mode the app's prices; on a plan
 *  sign-in nothing is billed per token, so a limit is noted, not enforced (`runtime.limit_on_plan`); any other own
 *  sign-in counts the dollars the runtime reports (its `usage.cost`), and one that reports none cannot run under a limit
 *  (`runtime.limit_not_metered`: real money may be spent that the app cannot count). `limit`: the limit the request
 *  carries. The core decides again at the start; a plan the doctor's rows do not show is found then. */
export type SpendBasis = 'app' | 'agent' | 'plan' | 'tokens';
export function spendPlan(s: RuntimeStatus, auth: string, limit: number | null): { basis: SpendBasis; refused: Msg | null; note: Msg | null } {
  if (auth !== 'own_login') return { basis: 'app', refused: null, note: null };
  if (ownAccountKind(s) === PLAN_ACCOUNT) return { basis: 'plan', refused: null, note: limit == null ? null : { code: 'runtime.limit_on_plan', args: { runtime: s.id } } };
  const cost = (modeCaps(s, auth)?.usage as UsageCaps | undefined)?.cost;
  const priced = !!cost && cost !== NO_COST;
  return { basis: priced ? 'agent' : 'tokens', refused: limit != null && !priced ? { code: 'runtime.limit_not_metered', args: { runtime: s.id } } : null, note: null };
}

/** The model a task on the runtime's own sign-in asks for (§8.4: the runtime's own models, from its probe, MR.6
 *  `RuntimeStatus.models`): the one chosen while the runtime still offers it, else its first, which the core takes too
 *  when a request names none (lib.rs `task_model`); null when it offers none (`runtime.no_models`). */
export const ownModel = (s: Pick<RuntimeStatus, 'models'>, chosen: string | null): string | null =>
  s.models.find((m) => m.id === chosen)?.id ?? s.models[0]?.id ?? null;
/** One of a runtime's own models by name, one way wherever it is named (the composer's chip, the task's header, its dock,
 *  its session line): the name the runtime's probe gave it (`RuntimeStatus.models`), else its id. Data either way. */
export const ownModelName = (list: readonly Pick<RuntimeStatus, 'id' | 'models'>[] | null, runtime: string, id: string): string =>
  list?.find((s) => s.id === runtime)?.models.find((m) => m.id === id)?.name ?? id;
// --------------------------------------------------------------------- a host the proxy refused an own sign-in (R1)

/** The core's notice that the proxy refused a host an own-login task asked for (runtime-spec §7.2; lib.rs, once per task and
 *  host): `{runtime, host}`. */
export const HOST_REFUSED = 'runtime.host_refused';
/** What the notice offers to allow: its host, for its runtime, where the runtime's entry is the user's own
 *  (`RuntimeStatus.user_entry`), which `add_own_login_host` writes; the core writes no built-in entry (`runtime.not_found`),
 *  so the notice of one offers nothing. */
export function hostToAllow(m: Msg, list: readonly Pick<RuntimeStatus, 'id' | 'user_entry'>[] | null): { runtime: string; host: string } | null {
  if (m.code !== HOST_REFUSED) return null;
  const runtime = String(m.args!.runtime), host = String(m.args!.host);
  return list?.some((s) => s.id === runtime && s.user_entry) ? { runtime, host } : null;
}

/** How many of an own sign-in's models the Agents page names before it says how many more (§8.6: OpenCode's own login
 *  offers dozens). */
export const MODELS_NAMED = 4;
/** The models line of an own sign-in: how many there are, the first `MODELS_NAMED` by name (else id), how many more. */
export const modelsLine = (models: readonly { id: string; name: string | null }[]): { n: number; named: string[]; more: number } =>
  ({ n: models.length, named: models.slice(0, MODELS_NAMED).map((m) => m.name ?? m.id), more: Math.max(0, models.length - MODELS_NAMED) });

// ------------------------------------------------------------------------------------- the ACP catalogue (§4.1, §8.6)

/** How an agent of the catalogue is distributed (runtimes.rs `CatalogueAgent::kind`), in words; a kind the window does not
 *  know is shown as written. */
export const ACP_KIND_KEYS: Readonly<Record<string, UiKey>> = {
  npx: 'agents.more_acp.kind.npx', uvx: 'agents.more_acp.kind.uvx', binary: 'agents.more_acp.kind.binary',
};
export const acpKindLabel = (kind: string): Label => { const k = own(ACP_KIND_KEYS, kind); return k ? { k } : { data: kind }; };
/** The catalogue's agents the filter keeps (by name or id, as the picker's filter does), in the snapshot's order. */
export const acpRows = <A extends { id: string; name: string }>(list: readonly A[], text: string): A[] => list.filter((a) => pickerMatch(text, a.name, a.id));

/** The picker's groups (§8.2), in their order: ready, needs something (a sign-in, an update, a key), not installed. */
export type PickerGroup = 'ready' | 'attention' | 'missing';
export const PICKER_GROUPS: readonly { id: PickerGroup; key: UiKey }[] = [
  { id: 'ready', key: 'agent.pop.group.ready' }, { id: 'attention', key: 'agent.pop.group.attention' }, { id: 'missing', key: 'agent.pop.group.missing' },
];
export const groupOf = (s: RuntimeStatus): PickerGroup => (!chosenOf(s) ? 'missing' : s.ready ? 'ready' : 'attention');
/** One row of the picker: the version in use, the auth modes the entry offers (a two-way switch when it offers two), the
 *  badge 「有些调用不先问」 only when it runs some calls without asking (§2.3), and why it is not ready, in one line. */
export type PickerRow = { s: RuntimeStatus; group: PickerGroup; version: string | null; modes: string[]; unasked: boolean; reason: Msg | null };
/** The picker's rows by group, each group in registry order (§4.3: the order breaks ties); a group with no row is left
 *  out. `keep` is the filter. */
export function pickerRows(list: readonly RuntimeStatus[], keep: (s: RuntimeStatus) => boolean): { group: PickerGroup; rows: PickerRow[] }[] {
  const rows = list.filter(keep).map((s): PickerRow => ({
    s, group: groupOf(s), version: chosenOf(s)?.version ?? null, modes: s.auth.map((a) => a.mode),
    unasked: !!s.caps && runsUnasked(coverageCells(s.caps)), reason: s.ready ? null : reasonOf(s),
  }));
  return PICKER_GROUPS.map((g) => ({ group: g.id, rows: rows.filter((r) => r.group === g.id) })).filter((g) => g.rows.length > 0);
}
/** The filter of the picker (type-ahead, §8.2): the name shown or the registry id holds the text, whatever its case. */
export function pickerMatch(text: string, name: string, id: string): boolean {
  const q = text.trim().toLocaleLowerCase();
  return !q || name.toLocaleLowerCase().includes(q) || id.includes(q);
}

/** The controls a role turns on that its runtime lacks (§8.3: fast mode, ultracode and its workflow agents), by the names
 *  `roles.runtime.lacks` says them with. */
export function roleLacks(s: Pick<RuntimeStatus, 'caps'>, rc: { fast: boolean; ultracode: boolean }): UiKey[] {
  const v = capsView(s.caps);
  return [...(rc.fast && !v.fast ? ['ctl.fast.label' as UiKey] : []), ...(rc.ultracode && !v.workflows ? ['ctl.ultracode.chip' as UiKey] : [])];
}

/** Messages the user typed during a turn (§8.2), by what the runtime does with them (`busy_message`, §2.1): those it still
 *  holds to run after the turns before them (`queue`; a task whose core sends no capabilities is Claude Code's, which
 *  queues), and those it took into the turn under way (`steer`). A turn's line ends one turn; a queued message starts its
 *  own when the one before it ends. The core's own messages to a stage are not the user's. */
export function busyMessages(items: readonly ({ id: number; type: string; by?: string })[], busy: string | undefined): { queued: Set<number>; steered: Set<number> } {
  const queued: number[] = [], steered = new Set<number>();
  let open = 0;
  for (const it of items) {
    if (it.type === 'user' && it.by !== 'secure-ade') {
      if (open === 0) open = 1;
      else if (busy === 'steer') steered.add(it.id);
      else { queued.push(it.id); open += 1; }
    } else if (it.type === 'turn' && open > 0) {
      open -= 1;
      queued.shift();
    }
  }
  return { queued: new Set(queued), steered };
}
export const BUSY_KEYS: Readonly<Record<'queued' | 'steered', UiKey>> = { queued: 'task.queued_message', steered: 'task.steered_message' };

/** The runtime an attempt ran on (§10.3): the core's `Attempt.runtime`, empty while its stage names none and has not
 *  started (it is resolved then); a record without the field is from before the runtime step, so Claude Code's (D27). */
export const attemptRuntime = (a: AttemptRuntime): string | null => (a.runtime === undefined ? UNNAMED_RUNTIME : a.runtime || null);
/** The agent a lane of a best-of-2 run implements with (§8.3: one prompt, two agents): its latest implement attempt's, as
 *  the core resolved it; before that attempt starts, the one its implement stage names (a lane's own for lane B), if any. */
export function laneAgent(run: { attempts: readonly (AttemptRuntime & { kind: string })[]; spec: { stages: readonly (WithChoice & { kind: string })[] } }): string | null {
  const last = [...run.attempts].reverse().find((x) => x.kind === 'implement');
  const named = run.spec.stages.find((s) => s.kind === 'implement')?.runtime?.id ?? null;
  return (last && attemptRuntime(last)) ?? named;
}

// --------------------------------------------------------------------------------- the install sheet

type CommandMethod = Extract<InstallMethod, { kind: 'command' }>;
/** A need by its name (§11.3); another program by its name and version. */
export const NEED_KEYS: Readonly<Record<string, UiKey>> = { node: 'install.need.node', windows: 'install.need.windows' };

/** What a method is and what it changes (§8.6): the folders and PATH it changes, whether the program
 *  updates itself, whether the installer asks questions; and what it needs first. A change of a
 *  kind the window does not know is not drawn. */
export function installFacts(m: CommandMethod): { changes: Txt[]; needs: Txt[] } {
  const changes: Txt[] = m.changes.flatMap((c): Txt[] => (c.kind === 'path_user' ? [{ k: 'install.change.path_user' }] : c.kind === 'folder' ? [{ k: 'install.change.folder', p: { path: c.path } }] : []));
  if (m.auto_updates === true) changes.push({ k: 'install.change.auto_update' });
  if (m.auto_updates === false) changes.push({ k: 'install.change.no_auto_update' });
  if (m.interactive) changes.push({ k: 'install.change.interactive' });
  const needs = m.needs.map((n): Txt => {
    const k = own(NEED_KEYS, n.name);
    return k ? ({ k, p: { version: n.min } } as Txt) : { k: 'install.need.generic', p: { name: n.name, version: n.min } };
  });
  return { changes, needs };
}

/** What the sheet runs: an install by a method, the update for the program's source, the sign-in
 *  (for one provider where the runtime signs in per provider), or a setup method an adapter's row names. */
export type SheetOp = { op: 'install' } | { op: 'update' } | { op: 'login'; provider: string | null } | { op: 'setup'; setup: string };
export const SHEET_TITLE: Readonly<Record<SheetOp['op'], UiKey>> = {
  install: 'install.title', update: 'install.title_update', login: 'install.title_login', setup: 'install.title_setup',
};

/** Where the console is, as the core last said (`runtime_install`). */
export type InstallProgress = { state: InstallState; exit_code: number | null };

/** The sheet's three steps (§8.8: check the command, install, detect) and its failure. `self`: the
 *  user chose 「我自己来」 and runs the command elsewhere; the third step then waits for 「重新检查」. */
export type SheetView = { step: 'check' } | { step: 'run' } | { step: 'detect'; self: boolean } | { step: 'failed'; code: number | null };

/** The step the sheet shows. While the console is open it waits; the runtime found moves it on (§11.3).
 *  When the console closes: an install that found the program, or any other command that ended with
 *  code 0, detects; anything else failed, with the code the console recorded. */
export function installView(o: { op: SheetOp['op']; started: boolean; self: boolean; progress: InstallProgress | null; found: boolean }): SheetView {
  if (o.self) return { step: 'detect', self: true };
  if (!o.started) return { step: 'check' };
  const p = o.progress;
  if (!p || p.state === 'waiting') return { step: 'run' };
  if (p.state === 'found') return { step: 'detect', self: false };
  const ok = o.op === 'install' ? o.found : p.exit_code === 0;
  return ok ? { step: 'detect', self: false } : { step: 'failed', code: p.exit_code };
}
export const SHEET_STEPS: readonly { id: 'check' | 'run' | 'detect'; key: UiKey }[] = [
  { id: 'check', key: 'install.step.check' }, { id: 'run', key: 'install.step.run' }, { id: 'detect', key: 'install.step.detect' },
];
/** The sheet's steps for what it runs: the middle step of an update, a sign-in or a setup runs a command
 *  in the console, which 「安装」 would misname. */
export const sheetSteps = (op: SheetOp['op']): readonly { id: 'check' | 'run' | 'detect'; key: UiKey }[] =>
  (op === 'install' ? SHEET_STEPS : SHEET_STEPS.map((s) => (s.id === 'run' ? { ...s, key: 'install.step.console' as UiKey } : s)));
/** What a method changes is said on an install only: an update or a sign-in changes no folder or PATH of
 *  its own here, and 「安装时会问你问题」 would misname it. What it needs is said for every one. */
export const sheetFacts = (op: SheetOp['op'], m: CommandMethod): { changes: Txt[]; needs: Txt[] } => {
  const f = installFacts(m);
  return op === 'install' ? f : { changes: [], needs: f.needs };
};

// ----------------------------------------------------------------------------------- the first run

/** The runtimes the first-run card offers to install, and the sentence each gets (§8.7: Claude Code and
 *  pi, the two the owner named). A runtime with install methods and a row here gets a card; the rest
 *  are on the Agents page (「更多 agent…」). */
export const ONBOARD_BLURB: Readonly<Record<string, UiKey>> = { 'claude-code': 'onboard.claude.blurb', pi: 'onboard.pi.blurb' };
export const FIX_KEYS: Readonly<Record<Fix, UiKey>> = { install: 'agents.install', update: 'onboard.fix.update', signin: 'onboard.fix.signin', service: 'onboard.fix.service' };

/** No runtime is ready: the home page's message box gives way to the first-run card (§8.7). */
export const noneReady = (list: readonly RuntimeStatus[]): boolean => !list.some((s) => s.ready);

/** The first-run card (§8.7): the runtimes installed but not ready first, each with its one fix; then
 *  an install card for each runtime it offers that is not installed. Q1 ("no": Claude Code runs on an
 *  API key here) decides their order as data: a runtime that offers its own sign-in comes first, since
 *  it needs nothing from the app (pi); then registry order. */
export function onboardView(list: readonly RuntimeStatus[]): { fixes: { s: RuntimeStatus; fix: Fix | null; why: Msg | null }[]; installs: { s: RuntimeStatus; blurb: UiKey }[] } {
  const fixes = list.filter((s) => chosenOf(s) && !s.ready).map((s) => ({ s, fix: fixOf(s), why: reasonOf(s) }));
  const ownLogin = (s: RuntimeStatus) => Number(s.auth.some((a) => a.mode === 'own_login'));
  const installs = list
    .map((s, i) => ({ s, i, blurb: own(ONBOARD_BLURB, s.id) }))
    .filter((x): x is { s: RuntimeStatus; i: number; blurb: UiKey } => !chosenOf(x.s) && x.s.installable && !!x.blurb)
    .sort((a, b) => ownLogin(b.s) - ownLogin(a.s) || a.i - b.i)
    .map(({ s, blurb }) => ({ s, blurb }));
  return { fixes, installs };
}
