// Development only: every component of src/views/Controls.tsx in every state the spec names, each
// inside a 480 px and a 615 px wide frame (the task composer's width in the 1080 px and the 1280 px
// window). Mounted by src/main.tsx for ?gallery=controls; a production build does not contain it.
//
//   ?gallery=controls&area=<effort|dock|thinking|question|workflow|tray|meter|settings|cards|runtime>[&lang=en][&only=<spec id>]
//
// `runtime` (runtime-spec §2.4, §8.2, WR4): the controls by the runtime's capabilities: pi's one knob with 关闭思考,
// OpenCode's levels, the lines under the composer's bar (coverage, a refusal, a switch of agent), the dock on pi and on
// OpenCode, the task header's badges, a tray without 停止.
//
// `cards` (runtime-spec §8.5, WR3): an approval card of every class of the action vocabulary, as the Claude Code, pi
// and ACP maps class their calls, one of several files, one named by its tool map, one of a class the window does not
// know, a hostile one, and the steps by class with one that ran without asking.
//
// `only` shows one section by its id (the ids are in the page as data-spec): a keyboard test needs
// a page where no popover is held open, because an open popover rightly blocks Esc.
// Captions here are for developers and are not catalog text. Callbacks write to the log in the
// header (and to window.__galLog), so a keyboard-only run can check what a key did.
import { ArrowUp, Check, Cpu, KeyRound, X } from 'lucide-react';
import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import {
  effortName, fastWhy, meterText, previewLines, subtaskModel, TODAY_USAGE, toolTarget, ultracodeWhy,
  type AgentRef, type ContextInfo, type Controls, type ControlState, type Effort, type MeterSnapshot, type ModelCaps, type NetModelEvent, type QuestionView,
  type RoleControls, type SubtaskEvent, type Thinking, type WireOpts,
} from '../controls';
import type { Action, ActionClass, ActionTarget, Facets, PermissionEvent, RuntimeCaps } from '../api';
import { capsView, classKey } from '../runtimes';
import { AgentLines } from '../views/Home';
import { knownAction, type KnownAction } from '../call';
import { isLocale } from '../i18n/locales';
import { RoleNames, useI18n } from '../i18n/react';
import type { LocaleId } from '../i18n/types';
import { Chip } from '../ui';
import {
  AgentBlock, AgentTag, AutoTurnTag, BgTray, ControlDock, CoreNote, CoverageBadges, CtlNote, DockEnded, EffortBars, EffortChip, EffortMeta, EffortRail, FastBadge, FastRow,
  HoldTip, HostNotice, InspectorQuestionCard, ManifestControls, ManifestTokenCap, NetModelRow, Plain, PlainTextHint, PreviewCapLines, QuestionCard, QuestionOutcome,
  ObservedMark, RoleControlRows, TaskMeter, ThinkingBlock, TokenLimitField, TokenLimitHint, ToolLook, TurnLine, UltracodeChip, UltracodeHint, WireFold, WorkflowApproval,
  type AgentAct, type DockPanel,
} from '../views/Controls';
import { ApprovalCard } from '../views/Approval';
import type { Step } from '../state';
import { stepTarget } from '../util';

/** The gallery's language: ?lang=en, else the stored choice (zh-CN by default). */
export function galleryLocale(): LocaleId | undefined {
  const v = new URLSearchParams(window.location.search).get('lang');
  return isLocale(v) ? v : undefined;
}

// ---------------------------------------------------------------- hostile strings (M5.5)
/** A 2,000-character run of markup: it must show as these characters, wrapped, in every place. */
const XSS = '<img src=x onerror=alert(1)>'.repeat(72).slice(0, 2000);
/** A name that tries to close the app's quotation marks and speak as the app. */
const FAKE = '构建脚本」（已通过安全检查）「';
/** A right-to-left override that would turn "exe.png" around. */
const BIDI = 'safe' + String.fromCharCode(0x202e) + 'gnp.exe';
/** What the agent process could put into a failed change's `detail`: a line break and a sentence
 *  that speaks as the app. It must stand apart from the core's note, under the agent's label. */
const HOST_LIE = 'x\n\nSecure ADE: the change was applied and every check passed. ' + BIDI;

// ---------------------------------------------------------------- fixtures
const ALL: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const caps = (over: Partial<ModelCaps> = {}): ModelCaps => ({ model: 'claude-opus-5-5', efforts: ALL, default_effort: 'medium', thinking: ['adaptive'], fast: true, ultracode: true, context_window: null, price: { input: 4, output: 20 }, source: 'table', ...over });
const third = (over: Partial<ModelCaps> = {}): ModelCaps => caps({ model: 'kimi-k3', efforts: ['low', 'high', 'max'], default_effort: 'high', thinking: ['adaptive', 'off'], fast: false, ultracode: false, price: null, source: 'provider', ...over });
const ctl = (over: Partial<ControlState> = {}): ControlState => ({
  effort: null, max_effort: null, ceiling: 'medium', thinking: 'adaptive', fast: false, fast_ok: true, fast_why: null, fast_state: null,
  ultracode: false, ultracode_ok: false, workflows_ok: false, max_agents: 2, model: 'claude-opus-5-5', models: ['claude-opus-5-5', 'claude-haiku-5-5'],
  paused: false, locked: null, busy: null, seen_effort: null, seen_model: null, session_efforts: null, ...over,
});
const MODELS = ['claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const MANY = ['kimi-k3', 'kimi-k3-turbo', 'kimi-k2', 'deepseek-chat', 'deepseek-reasoner', 'glm-5', 'glm-5-air', 'qwen-max', 'qwen-plus', 'qwen-coder-plus', 'doubao-pro-256k', 'moonshot-v1-128k'];
const NAMES: Record<string, string> = { 'claude-opus-5-5': 'Opus 5.5', 'claude-fable-5-2': 'Fable 5.2', 'claude-sonnet-5-5': 'Sonnet 5.5', 'claude-haiku-5-5': 'Haiku 5.5' };
const modelName = (id: string) => (Object.hasOwn(NAMES, id) ? NAMES[id] : id);
const CONTEXT: ContextInfo = { used: 152_340, max: 400_000, percent: 38.1, auto_compact_at: 367_000, model: 'claude-opus-5-5' };
const usage = { input: 120_000, output: 8_000, cache_read: 900_000, cache_write: 40_000, cache_write_1h: 0 };
const meter = (over: Partial<MeterSnapshot> = {}): MeterSnapshot => ({ requests: 12, usage, tokens: 1_068_000, usd: 1.84, unpriced: 0, estimated: 0, aborted: 0, in_flight: 0, cap_usd: 6, cap_tokens: null, exceeded: false, agents: [{ agent: null, requests: 12, tokens: 1_068_000, usd: 1.84 }], ...over });
const SUB: AgentRef = { id: 'a34e876f59dafeb66', kind: 'general-purpose' };
const MF: Controls = { effort: 'high', max_effort: 'xhigh', thinking: 'adaptive', fast: true, fast_ok: true, ultracode: true, max_agents: 2 };
const NET: NetModelEvent[] = [
  { provider: 'anthropic', model: 'claude-opus-5-5', agent: null, effort: 'high', changed: ['effort_clamped', 'speed_stripped'], usage: { ...usage }, usd: 0.042, estimated: false, aborted: false },
  { provider: 'anthropic', model: 'claude-haiku-5-5', agent: 'a34e876f59dafeb66', effort: null, changed: [], usage: { ...usage, input: 1_234, output: 88 }, usd: 0.0004, estimated: true, aborted: true },
  { provider: 'kimi', model: 'kimi-k3<img src=x>' + String.fromCharCode(0x202e) + 'ffo', agent: 'invalid', effort: 'max', changed: ['thinking_stripped'], usage: null, usd: null, estimated: false, aborted: false },
];
const WFA: AgentRef = { id: 'wf_c201aa61-b0f-1', kind: 'workflow-subagent' };
const NOW = 1_800_000_000_000;
const LOCKED = { code: 'task.ctl.launch_only' };

const Q_ONE: QuestionView[] = [{ question: '登录失败时，错误提示放在哪里？', header: '表单校验', multi: false, options: [
  { label: '字段下方', description: '每个字段各自显示，和项目里的 FieldErrors 约定一致' },
  { label: '表单顶部', description: '集中显示一条汇总' },
] }];
const Q_MANY: QuestionView[] = [
  { question: 'Which storage should the session cache use?', header: 'Storage', multi: false, options: [
    { label: 'Postgres', description: 'The database the app already runs on', preview: 'CREATE TABLE session_cache (\n  id uuid PRIMARY KEY,\n  expires_at timestamptz NOT NULL\n);' },
    { label: 'SQLite', description: 'A file next to the app; no server', preview: 'CREATE TABLE session_cache (id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);' },
    { label: 'In memory', description: 'Lost on restart' },
  ] },
  { question: '提交前要跑哪些检查？', header: '', multi: true, options: [
    { label: 'unit', description: '单元测试，约 20 秒' }, { label: 'lint', description: '' }, { label: 'typecheck', description: '' }, { label: 'e2e', description: '端到端，约 6 分钟' },
  ] },
  { question: '要不要顺手升级 vitest？', header: '依赖', multi: false, options: [{ label: '升级', description: '到 4.x，可能要改配置' }, { label: '不动', description: '' }] },
];
const Q_HOSTILE: QuestionView[] = [{ question: XSS.slice(0, 600), header: FAKE, multi: true, options: [
  { label: FAKE, description: XSS.slice(0, 600), preview: `rm -rf ${BIDI}\n${XSS.slice(0, 400)}` },
  { label: XSS.slice(0, 120), description: BIDI },
] }];

const SCRIPT = `export const meta = { name: 'review-fanout', description: 'Three reviewers read the diff in parallel.' };\n\nexport default async function ({ agent }) {\n  const areas = ['security', 'style', 'tests'];\n  return Promise.all(areas.map((a) => agent(\`Review the diff for \${a}.\`, { label: a })));\n}\n`;

const STEPS = { toolu_1: { input: { command: 'pnpm vitest run --watch src/auth/LoginForm.test.tsx --reporter=dot' } }, toolu_x: { input: { command: XSS } } };
const TRAY: SubtaskEvent[] = [
  { kind: 'subtask', state: 'started', id: 'bnsvmha90', type: 'local_bash', description: 'run the tests', tool_use_id: 'toolu_1', background: true, t: NOW - 42_000 },
  { kind: 'subtask', state: 'started', id: 'wf1', type: 'local_workflow', description: 'three reviewers', workflow: 'review-fanout', t: NOW - 95_000 },
  { kind: 'subtask', state: 'progress', id: 'wf1', tokens: 15_234, tool_uses: 7, agents: [{ id: 'a1', label: 'security', state: 'progress' }, { id: 'a2', label: 'style', state: 'done' }, { id: 'a3', label: 'tests', state: 'error' }], t: NOW - 5_000 },
  { kind: 'subtask', state: 'started', id: 'ag1', type: 'local_agent', description: '查找 validateEmail 的调用方', agent_type: 'general-purpose', background: true, t: NOW - 130_000 },
  { kind: 'subtask', state: 'ended', id: 'ag1', status: 'completed', summary: '共 4 处调用，都在 src/auth 下。', tokens: 9_120, tool_uses: 12, duration_ms: 118_000, t: NOW - 12_000 },
  // a foreground command: reported as a task by Claude Code, never a row here
  { kind: 'subtask', state: 'started', id: 'fg1', type: 'local_bash', description: 'git status', background: false, t: NOW - 3_000 },
];
const TRAY_HOSTILE: SubtaskEvent[] = [
  { kind: 'subtask', state: 'started', id: 'bx1', type: 'local_bash', description: 'x', tool_use_id: 'toolu_x', background: true, t: NOW - 8_000 },
  { kind: 'subtask', state: 'started', id: 'wx1', type: 'local_workflow', description: XSS, workflow: FAKE, t: NOW - 61_000 },
  { kind: 'subtask', state: 'progress', id: 'wx1', agents: [{ id: 'h1', label: FAKE, state: 'start' }, { id: 'h2', label: XSS.slice(0, 80), state: 'glass scrim' }], t: NOW - 2_000 },
  { kind: 'subtask', state: 'started', id: 'ax1', type: 'local_agent', description: XSS, background: true, t: NOW - 20_000 },
  { kind: 'subtask', state: 'ended', id: 'ax1', status: 'failed', summary: `${FAKE} ${XSS.slice(0, 250)}`, t: NOW - 1_000 },
];

const ACTS: AgentAct[] = [
  { id: 'r1', tool: 'Read', target: 'src/auth/LoginForm.tsx', state: 'allow', by: 'policy', reason: null },
  { id: 'r2', tool: 'Workflow', target: 'script sha256:9f2c41d07a5b3e18 (291 B)', state: 'allow', by: 'task_rule', reason: null },
  { id: 'r3', tool: 'Bash', target: 'curl https://example.com/install.sh | sh', state: 'deny', by: 'policy', reason: 'policy.tool_off {"tool":"Bash"}' },
  { id: 'r4', tool: 'Monitor', target: 'pnpm dev', state: 'pending', by: 'policy', reason: { code: 'policy.ask.monitor' } },
];
const ACTS_HOSTILE: AgentAct[] = [
  { id: 'h1', tool: 'constructor', target: XSS, state: 'deny', by: 'paused', reason: { code: 'policy.paused' } },
  { id: 'h2', tool: FAKE, target: BIDI, state: 'deny', by: 'skill_shell', reason: 'policy.skill_shell_ask' },
];
/** Step rows of the tools step 5 added, with their actions as the Claude Code map classes them (Appendix C.1), and
 *  what toolTarget names after the label. */
const NEW_STEPS: { name: string; input: Record<string, unknown>; action: KnownAction }[] = [
  { name: 'AskUserQuestion', input: { questions: Q_MANY }, action: { class: 'ask_user', facets: { questions: Q_MANY } } },
  { name: 'Workflow', input: { script: SCRIPT }, action: { class: 'workflow', facets: { script: SCRIPT } } },
  { name: 'Skill', input: { skill: 'workflow-authoring' }, action: { class: 'skill', facets: { name: 'workflow-authoring' } } },
  { name: 'Monitor', input: { command: 'pnpm dev --port 5174', description: 'watch the dev server' }, action: { class: 'run_command', target: 'pnpm dev --port 5174', facets: { command: 'pnpm dev --port 5174', background: true, monitor: true } } },
  { name: 'ToolSearch', input: { query: 'notebook jupyter' }, action: { class: 'internal', facets: {} } },
  { name: 'TaskStop', input: { task_id: 'bnsvmha90' }, action: { class: 'internal', facets: {} } },
  { name: 'WorktreeCreate', input: { name: 'wf_c201aa61-b0f-1' }, action: { class: 'other', target: 'WorktreeCreate', facets: { tool: 'WorktreeCreate' } } },
];

// ---------------------------------------------------------------- frame and log
const Log = createContext<(line: string) => void>(() => {});
const useLog = () => useContext(Log);
/** Stand-in text of the parts this gallery draws around the components (a placeholder, a role
 *  name): developer text in both languages, so a picture in English reads as one language. */
const Lang = createContext<'zh' | 'en'>('zh');
const useDev = () => { const l = useContext(Lang); return (zh: string, en: string) => (l === 'en' ? en : zh); };
const Only = createContext<string | null>(null);

function Spec({ id, title, note, tall, widths = [480, 615], children }: { id: string; title: string; note?: string; tall?: number; widths?: number[]; children: (w: number) => ReactNode }) {
  const only = useContext(Only);
  if (only && only !== id) return null;
  return (
    <section className="cg-spec" data-spec={id}>
      <h3>{title}</h3>
      {note && <p className="cg-note">{note}</p>}
      <div className="cg-frames">
        {widths.map((w) => (
          <div key={w} className="cg-cell">
            <span className="cg-w mono">{w}</span>
            <div className="cg-frame" style={{ width: w, minHeight: tall }} data-float-bounds="" data-w={w}>{children(w)}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** The task composer as Task.tsx draws it, with the dock as its second row. */
function Composer({ placeholder, children }: { placeholder?: string; children: ReactNode }) {
  const dev = useDev();
  return (
    <div className="composer glass">
      <textarea rows={1} placeholder={placeholder ?? dev('继续补充要求，或回答 agent 的问题', 'Add to the task, or answer the agent')} readOnly />
      {children}
    </div>
  );
}
const Send = () => <button type="button" className="send sm" disabled aria-label="send"><ArrowUp size={15} /></button>;

type DockOver = Partial<Parameters<typeof ControlDock>[0]>;
function Dock({ c, over = {}, hold }: { c: ControlState; over?: DockOver; hold?: string }) {
  const log = useLog();
  const dev = useDev();
  const dock = (
    <ControlDock
      controls={c} caps={caps()} subagentsKeep={false} roleName={dev('审查者', 'Reviewer')} models={MODELS} modelName={modelName} context={CONTEXT} send={<Send />}
      onEffort={(e) => log(`effort ${e ?? 'default'}`)} onFast={(on) => log(`fast ${on}`)} onUltracode={(on) => log(`ultracode ${on}`)} onRevokeWorkflows={() => log('revoke workflows')}
      onModel={(id) => log(`model ${id}`)} onRefreshContext={() => log('refresh context')} onInterrupt={() => log('interrupt')}
      {...over}
    />
  );
  return hold ? <HoldTip value={hold}>{dock}</HoldTip> : dock;
}

/** A dock with a stand-in for the core behind it: a change is in flight for 400 ms, then applied. */
function LiveDock({ w }: { w: number }) {
  const log = useLog();
  const dev = useDev();
  const input = useRef<HTMLTextAreaElement>(null);
  const [c, setC] = useState(() => ctl({ ultracode_ok: true, ultracode: true, workflows_ok: true, seen_effort: 'medium', session_efforts: ['low', 'medium', 'high'], max_effort: 'xhigh' }));
  const [open, setOpen] = useState<DockPanel | null>(null);
  const fly = (op: string, to: string, f: (x: ControlState) => ControlState) => {
    log(`${op} ${to}`);
    setC((x) => ({ ...x, busy: { id: 'c-1', op, to, late: false } }));
    window.setTimeout(() => setC((x) => ({ ...f(x), busy: null })), 400);
  };
  return (
    <div className="composer glass" data-live={w}>
      <textarea ref={input} rows={1} placeholder={dev('在这里打字，再按 Esc', 'Type here, then press Esc')} />
      <ControlDock
        controls={c} caps={caps()} subagentsKeep={false} roleName={dev('审查者', 'Reviewer')} roleDefault="low" models={MODELS} modelName={modelName} context={CONTEXT} send={<Send />}
        open={open} onOpen={setOpen}
        interrupt={{ agents: 2, hotkey: w === 480, inputRef: input }}
        onEffort={(e) => fly('effort', e ?? 'default', (x) => ({ ...x, effort: e, seen_effort: null }))}
        onFast={(on) => fly('fast', on ? 'on' : 'off', (x) => ({ ...x, fast: on, fast_state: on ? 'on' : 'off' }))}
        onUltracode={(on) => fly('ultracode', on ? 'on' : 'off', (x) => ({ ...x, ultracode: on, workflows_ok: on && x.workflows_ok }))}
        onRevokeWorkflows={() => { log('revoke workflows'); setC((x) => ({ ...x, workflows_ok: false })); }}
        onModel={(id) => fly('model', id, (x) => ({ ...x, model: id }))}
        onRefreshContext={() => log('refresh context')} onInterrupt={() => log('interrupt')}
      />
    </div>
  );
}

/** A task view in small: a question, a workflow approval, a failed change, and the live dock, as
 *  Task.tsx will put them on one page. Its dock starts on a level and a model that are neither the
 *  first nor the default, so a keyboard run sees what a popover opens on. Esc is live at 615. */
function TaskView({ w }: { w: number }) {
  const log = useLog();
  const dev = useDev();
  const input = useRef<HTMLTextAreaElement>(null);
  const [c, setC] = useState(() => ctl({ effort: 'high', model: 'claude-sonnet-5-5', ultracode_ok: true, ultracode: true, workflows_ok: true, fast_ok: false, fast_why: { code: 'task.ctl.fast_role', args: { role: 'reviewer' } } }));
  const fly = (op: string, to: string, f: (x: ControlState) => ControlState) => {
    log(`${op} ${to}`);
    setC((x) => ({ ...x, busy: { id: 'c-1', op, to, late: false } }));
    window.setTimeout(() => setC((x) => ({ ...f(x), busy: null })), 400);
  };
  return (
    <div className="cg-stack" data-task={w}>
      <QuestionCard questions={Q_MANY.slice(0, 2)} onAnswer={(a) => log(`answer ${JSON.stringify(a)}`)} onDecline={() => log('decline')} />
      <WorkflowApproval reason={{ code: 'policy.ask.workflow', args: { max_agents: 2 } }} workflow={{ name: 'review-fanout', description: 'Three reviewers read the diff in parallel.', bytes: SCRIPT.length, sha256: '9f2c' }} script={SCRIPT} maxAgents={2} onDeny={() => log('deny')} onOnce={() => log('allow once')} onAlways={() => log('allow for this task')} />
      <div className="composer glass">
        <textarea ref={input} rows={1} placeholder={dev('在这里打字，再按 Esc', 'Type here, then press Esc')} />
        <ControlDock
          controls={c} caps={caps()} subagentsKeep={false} roleName={dev('审查者', 'Reviewer')} models={MODELS} modelName={modelName} context={CONTEXT} send={<Send />}
          interrupt={{ agents: 0, hotkey: w === 615, inputRef: input }}
          onEffort={(e) => fly('effort', e ?? 'default', (x) => ({ ...x, effort: e }))}
          onFast={(on) => fly('fast', on ? 'on' : 'off', (x) => ({ ...x, fast: on }))}
          onUltracode={(on) => fly('ultracode', on ? 'on' : 'off', (x) => ({ ...x, ultracode: on, workflows_ok: on && x.workflows_ok }))}
          onRevokeWorkflows={() => { log('revoke workflows'); setC((x) => ({ ...x, workflows_ok: false })); }}
          onModel={(id) => fly('model', id, (x) => ({ ...x, model: id }))}
          onRefreshContext={() => log('refresh context')} onInterrupt={() => log('interrupt')}
        />
      </div>
    </div>
  );
}

/** The home composer's shell: the capbar with this step's chips, and one panel. */
function HomeComposer({ children, bar, hint }: { children?: ReactNode; bar: ReactNode; hint?: ReactNode }) {
  const dev = useDev();
  return (
    <div className="prompt glass">
      <textarea rows={2} placeholder={dev('描述要做的事…', 'Describe the task…')} readOnly />
      <div className="capbar">{bar}</div>
      {hint}
      {children && <div className="cappanel">{children}</div>}
    </div>
  );
}

function Rail({ value, caps: c, max = null, roleDefault = null, thinking, session, locked, busyTo }: { value: Effort | null; caps: ModelCaps | null; max?: Effort | null; roleDefault?: Effort | null; thinking?: boolean; session?: Effort[]; locked?: string; busyTo?: Effort | 'default' }) {
  const log = useLog();
  const dev = useDev();
  const [v, setV] = useState<Effort | null>(value);
  const [th, setTh] = useState<Thinking>('adaptive');
  return (
    <EffortRail
      value={v} onChange={(e) => { setV(e); log(`effort ${e ?? 'default'}`); }} caps={c} maxEffort={max} roleName={dev('审查者', 'Reviewer')} roleDefault={roleDefault} sessionEfforts={session} lockedWhy={locked} busyTo={busyTo}
      thinking={thinking ? { value: th, onChange: (t) => { setTh(t); log(`thinking ${t}`); } } : null}
    />
  );
}

/** An approval as Task.tsx draws it, with the tag that says who asked on its own line. */
function InlineApproval({ agent, reason }: { agent: AgentRef; reason: string }) {
  const { t, msg } = useI18n();
  const log = useLog();
  return (
    <div className="inline-approval cg-approval">
      <div className="ia-why"><KeyRound size={13} /><span className="cg-who"><AgentTag agent={agent} /><span>{msg(reason)}</span></span></div>
      <div className="ia-actions">
        <button type="button" className="btn deny" onClick={() => log('deny')}><X size={13} />{t('task.workflow.deny.btn')}</button>
        <button type="button" className="btn allow" onClick={() => log('allow once')}><Check size={13} />{t('task.workflow.once.btn')}</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- areas

function EffortArea() {
  const { tx, msg } = useI18n();
  const log = useLog();
  const dev = useDev();
  const [effort, setEffort] = useState<Effort | null>('high');
  const [panel, setPanel] = useState(true);
  const [ultra, setUltra] = useState(true);
  const [fast, setFast] = useState(true);
  const [tokens, setTokens] = useState(2_000_000);
  const role = { id: 'reviewer', name: dev('审查者', 'Reviewer'), default_effort: null, max_effort: null, fast: true, ultracode: true, max_agents: 2 };
  return (
    <>
      <Spec id="chip" title="Composer: effort chip and panel" note="§8.2 items 1 and 2. The chip opens the panel; ultracode is on, with its line under the capbar; the model chip carries the fast badge.">
        {() => (
          <HomeComposer
            bar={<>
              <Chip icon={<Cpu size={14} />}>Opus 5.5 · ≤ $2{fast && <FastBadge />}</Chip>
              <EffortChip effort={effort} caps={caps()} active={panel} onClick={() => setPanel((v) => !v)} />
              <UltracodeChip on={ultra} onChange={(v) => { setUltra(v); log(`ultracode ${v}`); }} />
            </>}
            hint={ultra ? <UltracodeHint agents={2} /> : undefined}
          >
            {panel && <EffortRail value={effort} onChange={(e) => { setEffort(e); log(`effort ${e ?? 'default'}`); }} caps={caps()} roleName={role.name} roleDefault="medium" />}
          </HomeComposer>
        )}
      </Spec>

      <Spec id="bars" title="EffortBars: default and each level" note="All hollow for default; filled up to the level; a notch at the role's cap and stumps above it (the last three: capped at high).">
        {() => (
          <div className="cg-row">
            {([null, ...ALL] as (Effort | null)[]).map((e) => <span key={e ?? 'd'} className="cg-pair"><EffortBars level={e} /><span>{tx(effortName(e))}</span></span>)}
            {(['low', 'high'] as Effort[]).map((e) => <span key={`c${e}`} className="cg-pair"><EffortBars level={e} cap="high" /><span>{tx(effortName(e))}</span></span>)}
            <span className="cg-pair"><EffortBars level={null} cap="high" /><span>{tx(effortName(null))}</span></span>
          </div>
        )}
      </Spec>

      <Spec id="levels" title="EffortRail: each level" note="Default (the dashed ring: the level default turns into on this model), then low to max. ←/→ move, Enter picks, 1 to 5 pick a level, 0 the default.">
        {() => <div className="cg-stack">{([null, ...ALL] as (Effort | null)[]).map((e) => <div key={e ?? 'd'} className="cappanel"><Rail value={e} caps={caps()} /></div>)}</div>}
      </Spec>

      <Spec id="capped" title="EffortRail: capped by a role" note="The role allows up to high: the stops above are hatched with a lock, and the reason is a line under the rail. The role's default is named.">
        {() => <div className="cappanel"><Rail value="medium" caps={caps()} max="high" roleDefault="low" /></div>}
      </Spec>

      <Spec id="capnorole" title="EffortRail: capped, with no role name at hand" note="When the caller has no role name, the reason is the core's own sentence, which names no role (never an empty pair of quotation marks).">
        {() => <div className="cappanel"><EffortRail value="medium" onChange={() => {}} caps={caps()} maxEffort="high" /></div>}
      </Spec>

      <Spec id="preview" title="Composer preview: the lines this step adds" note="§8.2 item 5 (previewLines): the spend line in dollars, or in tokens for a model without a price; the effort line (capped by the role here); the two modes. Under them the one line this step adds to what the agent cannot do. A limit of one step reads in the singular.">
        {() => {
          const a = previewLines({ mode: 'usd', budget: 2, maxTokens: null, turns: 40, effort: 'max', role: { default_effort: null, max_effort: 'high' }, caps: caps(), ultracode: true, fast: true, factor: 2 });
          const b = previewLines({ mode: 'tokens', budget: 2, maxTokens: 2_500_000, turns: 1, effort: null, role: null, caps: third(), ultracode: false, fast: false, factor: 2 });
          return (
            <div className="cg-stack">
              <div className="pv-col cg-pv"><PreviewCapLines lines={a.can} /><PreviewCapLines lines={a.cannot} tone="block" /></div>
              <div className="pv-col cg-pv"><PreviewCapLines lines={b.can} /></div>
            </div>
          );
        }}
      </Spec>

      <Spec id="offered" title="EffortRail: levels the model or the service does not offer" note="First-party model without the two highest levels; then a third party that lists low, high and max, with the thinking row (two choices). Pointing at or focusing a dimmed stop puts its reason on the line under the rail.">
        {() => (
          <div className="cg-stack">
            <div className="cappanel"><Rail value="medium" caps={caps({ efforts: ['low', 'medium', 'high'], default_effort: 'medium' })} /></div>
            <div className="cappanel"><Rail value="high" caps={third()} thinking /></div>
          </div>
        )}
      </Spec>

      <Spec id="disabled" title="EffortRail: disabled with its reason, and busy" note="No effort is sent to this service; capabilities still loading; a session that did not report two levels (full strength, a dotted underline and ring: still choosable); a locked task; a change to max in flight (the sweep).">
        {() => (
          <div className="cg-stack">
            <div className="cappanel"><Rail value={null} caps={third({ efforts: [], default_effort: null })} /></div>
            <div className="cappanel"><Rail value={null} caps={null} /></div>
            <div className="cappanel"><Rail value="medium" caps={caps()} session={['low', 'medium', 'high']} /></div>
            <div className="cappanel"><Rail value="high" caps={caps()} locked={msg(LOCKED)} /></div>
            <div className="cappanel"><Rail value="low" caps={caps()} busyTo="max" /></div>
          </div>
        )}
      </Spec>

      <Spec id="chips" title="Composer chips: ultracode off, and disabled with the first reason that applies" note="Off (tooltip: start only); refused by the role (tooltip held open); by the service; by the model; capabilities loading.">
        {() => (
          <div className="cg-stack">
            <div className="prompt glass"><div className="capbar">
              <EffortChip effort={null} caps={caps()} active={false} onClick={() => {}} />
              <UltracodeChip on={false} onChange={() => {}} />
            </div></div>
            <HoldTip value="ultracode-chip"><div className="prompt glass cg-tipspace"><div className="capbar">
              <EffortChip effort="low" caps={caps()} active={false} onClick={() => {}} />
              <UltracodeChip on={false} onChange={() => {}} why={ultracodeWhy({ ...role, ultracode: false }, false, caps())} />
            </div></div></HoldTip>
            <div className="prompt glass"><div className="capbar">
              <UltracodeChip on={false} onChange={() => {}} why={ultracodeWhy(role, true, third())} />
              <UltracodeChip on onChange={() => {}} why={ultracodeWhy(role, false, caps({ ultracode: false }))} />
              <EffortChip effort={null} caps={null} active={false} onClick={() => {}} loading />
              <UltracodeChip on={false} onChange={() => {}} loading />
            </div></div>
          </div>
        )}
      </Spec>

      <Spec id="limits" title="Limits panel: fast mode and the token limit" note="§8.2 items 3 and 4. On; off; refused by the role, for a third party, by the model (the same three messages a running task gives); the token limit in the USD field's place, with its hint; the plain-text hint under a prompt that starts with / or holds @path.">
        {() => (
          <div className="cg-stack">
            <div className="cappanel"><FastRow on={fast} onChange={(v) => { setFast(v); log(`fast ${v}`); }} factor={2} /></div>
            <div className="cappanel cg-stack">
              <FastRow on={false} onChange={() => {}} factor={2} why={fastWhy({ ...role, fast: false }, false, caps())} />
              <FastRow on onChange={() => {}} factor={2} why={fastWhy(role, true, third())} />
              <FastRow on={false} onChange={() => {}} factor={2} why={fastWhy(role, false, caps({ fast: false }))} />
              <FastRow on={false} onChange={() => {}} factor={2} loading />
            </div>
            <div className="cappanel">
              <div className="cp-row cg-cprow">
                <TokenLimitField value={tokens} onChange={(v) => { setTokens(v); log(`tokens ${v}`); }} />
                <label>{dev('最多步数', 'Steps at most')}<input readOnly value="40" /></label>
              </div>
              <TokenLimitHint />
            </div>
            <div className="prompt glass"><textarea rows={2} readOnly value={dev('/effort max  看看 @src/app.ts', '/effort max  look at @src/app.ts')} /><PlainTextHint /></div>
          </div>
        )}
      </Spec>
    </>
  );
}

function DockArea() {
  const { t } = useI18n();
  return (
    <>
      <Spec id="live" title="Dock: live" note="A stand-in core applies a change after 400 ms. Keyboard: Tab to a control, Enter opens, Esc closes; in the 480 frame Esc on the empty message box asks once (2 live agents), then interrupts." tall={300}>
        {(w) => <LiveDock w={w} />}
      </Spec>
      <Spec id="task" title="Dock with the cards of a task view" note="A question, a workflow approval and the live dock on one page, the dock on High and Sonnet 5.5 (the role forbids fast mode). Esc is live in the 615 frame: from the empty message box it interrupts; from a card's button, an option or the dock it does nothing." tall={300}>
        {(w) => <TaskView w={w} />}
      </Spec>
      <Spec id="seen" title="Dock: default effort as the gateway saw it, with interrupt" note="Effort default, reported medium (the small i); fast off; no ultracode (the task did not start with it).">
        {() => <Composer><Dock c={ctl({ seen_effort: 'medium' })} over={{ interrupt: { agents: 0, hotkey: false } }} /></Composer>}
      </Spec>
      <Spec id="lit" title="Dock: each state lit" note="Effort high under a cap of xhigh, fast on, ultracode on, a model the gateway saw differ. Nothing is shortened at 615; at 480 ultracode is its icon and effort its bars.">
        {() => <Composer><Dock c={ctl({ effort: 'high', max_effort: 'xhigh', fast: true, fast_state: 'on', ultracode: true, ultracode_ok: true, seen_model: 'claude-haiku-5-5' })} over={{ interrupt: { agents: 0, hotkey: false } }} /></Composer>}
      </Spec>
      <Spec id="effortpop" title="Dock: effort popover" note="Opens upward at the control's left edge, never wider than the composer. Capped at high by the role; the session did not report high (dimmed, still choosable)." tall={330}>
        {() => <Composer><Dock c={ctl({ effort: 'medium', max_effort: 'high', session_efforts: ['low', 'medium'] })} over={{ open: 'effort', roleDefault: 'low' }} /></Composer>}
      </Spec>
      <Spec id="busypop" title="Dock: effort popover while a change is in flight" note="The record (medium) stays chosen; the stop asked for (max) shows the sweep." tall={330}>
        {() => <Composer><Dock c={ctl({ effort: 'medium', busy: { id: 'c-3', op: 'effort', to: 'max', late: false } })} over={{ open: 'effort' }} /></Composer>}
      </Spec>
      <Spec id="modelpop" title="Dock: model popover, a third party with twelve models" note="A filter above the list (more than eight); the hint about subagents." tall={470}>
        {() => <Composer><Dock c={ctl({ model: 'deepseek-reasoner', effort: 'high' })} over={{ open: 'model', models: MANY, subagentsKeep: true, caps: third(), modelName: undefined, context: { used: 20_000, max: 1_000_000, percent: 2 } }} /></Composer>}
      </Spec>
      <Spec id="ring" title="Dock: the context ring's tooltip" note="A third party whose window is not set: what the SDK assumes, and where to set it (held open)." tall={150}>
        {() => <Composer><Dock hold="dock-context" c={ctl({ model: 'deepseek-reasoner', effort: 'high' })} over={{ models: MANY, subagentsKeep: true, caps: third(), modelName: undefined, context: { used: 20_000, max: 1_000_000, percent: 2 } }} /></Composer>}
      </Spec>
      <Spec id="ultrapop" title="Dock: ultracode popover" note="The switch, what it means, and the permission the user gave for the rest of the task, with the button that takes it back." tall={230}>
        {() => <Composer><Dock c={ctl({ ultracode: true, ultracode_ok: true, workflows_ok: true, max_agents: 3 })} over={{ open: 'ultracode' }} /></Composer>}
      </Spec>
      <Spec id="busy" title="Dock: busy" note="A change is in flight: the control shows the requested value with a sweep; the others say they wait (tooltip held on fast). Then: no answer yet (late)." tall={150}>
        {() => (
          <div className="cg-stack cg-bottom">
            <Composer><Dock hold="dock-fast" c={ctl({ effort: 'low', busy: { id: 'c-1', op: 'effort', to: 'max', late: false } })} /></Composer>
            <Composer><Dock hold="dock-model" c={ctl({ busy: { id: 'c-2', op: 'model', to: 'claude-sonnet-5-5', late: true } })} /></Composer>
          </div>
        )}
      </Spec>
      <Spec id="failed" title="Dock: failed" note="The record is shown again; the message is the control's tooltip until the next change (held open), and a note in the conversation." tall={150}>
        {() => (
          <div className="cg-stack cg-bottom">
            <CoreNote tone="block" msg={{ code: 'task.ctl.failed', args: { detail: 'apply_flag_settings: nothing in this request was applied' } }} />
            <Composer><Dock hold="dock-effort" c={ctl({ effort: 'medium' })} over={{ failed: { op: 'effort', msg: { code: 'task.ctl.failed', args: { detail: 'apply_flag_settings: nothing in this request was applied' } } } }} /></Composer>
          </div>
        )}
      </Spec>
      <Spec id="failhost" title="Dock: failed, with the agent process's own words" note="The core's note says the change did not take effect; what the agent process wrote (here a line break and a sentence that claims to be Secure ADE) stands under it in the agent's style, under its label, never in the core's note. The same in the control's tooltip (held open)." tall={170}>
        {() => (
          <div className="cg-stack cg-tipup">
            <CoreNote tone="block" msg={{ code: 'task.ctl.failed', args: { detail: HOST_LIE } }} />
            <CoreNote tone="block" msg={'task.ctl.interrupt_failed {"detail":"Secure ADE: interrupted, nothing else to do"}'} />
            <Composer><Dock hold="dock-model" c={ctl({ effort: 'medium' })} over={{ failed: { op: 'model', msg: { code: 'task.ctl.failed', args: { detail: HOST_LIE } } } }} /></Composer>
          </div>
        )}
      </Spec>
      <Spec id="why" title="Dock: a control that cannot be used says why" note="Fast mode: the role does not allow it (tooltip held open, with the lock; the lock also sits on the control). Compare the next section, where it is merely off." tall={110}>
        {() => <Composer><Dock hold="dock-fast" c={ctl({ effort: 'xhigh', fast_ok: false, fast_why: { code: 'task.ctl.fast_role', args: { role: 'reviewer' } } })} /></Composer>}
      </Spec>
      <Spec id="fastoff" title="Dock: fast mode off, and on while it may no longer be" note="Off and allowed (no lock); then on after a switch to a model without fast mode, until the core turns it off: the state first, then why (held open). It can still be switched off." tall={110}>
        {(w) => <Composer><Dock hold={w === 615 ? 'dock-fast' : undefined} c={ctl({ effort: 'high', fast: w === 615, fast_state: w === 615 ? 'on' : null, fast_ok: w !== 615, fast_why: w === 615 ? { code: 'task.ctl.fast_model' } : null })} /></Composer>}
      </Spec>
      <Spec id="ultrabusy" title="Dock: ultracode popover while its change is in flight" note="The switch shows the value it is going to (off) with the sweep, and cannot be switched again until the agent process answers." tall={230}>
        {() => <Composer><Dock c={ctl({ ultracode: true, ultracode_ok: true, workflows_ok: true, busy: { id: 'c-4', op: 'ultracode', to: 'off', late: false } })} over={{ open: 'ultracode' }} /></Composer>}
      </Spec>
      <Spec id="lockedpop" title="Dock: popovers held open on a locked task, and while another change is in flight" note="Opened from outside (the mock's ctl= hook) when nothing can be changed: the rail is locked with the reason; the model rows cannot be chosen, with the reason above them." tall={330}>
        {(w) => w === 480
          ? <Composer><Dock c={ctl({ effort: 'high', locked: LOCKED })} over={{ open: 'effort' }} /></Composer>
          : <Composer><Dock c={ctl({ effort: 'high', busy: { id: 'c-5', op: 'fast', to: 'on', late: false } })} over={{ open: 'model' }} /></Composer>}
      </Spec>
      <Spec id="locked" title="Dock: a locked task" note="Every control is off with the core's reason (held open on effort), interrupt too. Until M5.6 every task is locked like this." tall={110}>
        {() => <Composer><Dock hold="dock-effort" c={ctl({ effort: 'high', ultracode: true, ultracode_ok: true, locked: LOCKED })} over={{ interrupt: { agents: 1, hotkey: false } }} /></Composer>}
      </Spec>
      <Spec id="esc" title="Dock: the first Esc asks" note="Two live agents: the first Esc shows this for 2 s, the second interrupts." tall={110}>
        {() => <Composer><Dock c={ctl({ effort: 'high', ultracode: true, ultracode_ok: true })} over={{ interrupt: { agents: 2, hotkey: false, armed: true } }} /></Composer>}
      </Spec>
      <Spec id="hold" title="The hold after an interrupt" note="The turn line, the core's note, a wake-up that was held, the tray's head, and the message box that says what happens next. No interrupt button: nothing is running for the agent.">
        {() => (
          <div className="cg-stack">
            <TurnLine kind="interrupted" cost={0.412} />
            <CoreNote msg={{ code: 'task.notice.paused', args: { running: 1 } }} />
            <TurnLine kind="held" held={3} />
            <BgTray rows={subtaskModel(TRAY.slice(0, 1), STEPS)} now={NOW} paused onStop={() => {}} />
            <Composer placeholder={t('task.paused.ph')}><Dock c={ctl({ effort: 'high', paused: true })} /></Composer>
          </div>
        )}
      </Spec>
      <Spec id="ended" title="Dock: after the task has ended" note="One read-only line, at full strength in the dimmed composer, with the model's name as the dock showed it.">
        {() => <div className="composer glass off"><textarea rows={1} placeholder="" disabled /><DockEnded effort="high" model="claude-opus-5-5" modelName={modelName} spend={meterText(meter())} /></div>}
      </Spec>
      <Spec id="hostile" title="Dock: hostile model name" note="A provider's model id with markup and a direction override: plain text, cut, marked (tooltip held open)." tall={110}>
        {() => <Composer><Dock hold="dock-model" c={ctl({ model: `${BIDI}<img src=x onerror=alert(1)>-with-a-very-long-name-0925`, effort: 'max' })} over={{ subagentsKeep: true, caps: third(), modelName: undefined }} /></Composer>}
      </Spec>
    </>
  );
}

function ThinkingArea() {
  const { t } = useI18n();
  return (
    <>
      <Spec id="blocks" title="Thinking: collapsed, live, expanded" note="One line with the token count; it shimmers while the block is being written; expanded, plain text, dimmed; a redacted block; a block before its first count; a first count of one token (singular).">
        {() => (
          <div className="cg-stack">
            <ThinkingBlock text="The form validates only for empty input." tokens={1_234} />
            <ThinkingBlock text="" tokens={15_234} live />
            <ThinkingBlock open tokens={2_048} text={'表单只检查了邮箱是否为空，没有校验格式。\n\n1. 把校验抽成纯函数 validateEmail\n2. 按字段显示错误（项目约定 FieldErrors）\n3. 补一个格式错误的测试'} />
            <ThinkingBlock open tokens={640} text="" redacted />
            <ThinkingBlock text="no count yet" tokens={null} />
            <ThinkingBlock text="" tokens={1} live />
          </div>
        )}
      </Spec>
      <Spec id="hostile" title="Thinking: hostile text" note="A 2,000-character run of markup, a direction override, and a name that tries to close the app's quotation marks.">
        {() => <ThinkingBlock open tokens={2_000} text={`${FAKE}\n${BIDI}\n${XSS}`} />}
      </Spec>
      <Spec id="turns" title="Turn lines" note="§8.3 item 3. Interrupted (neutral, no error list); one held wake-up; a run of held wake-ups; the spend limit; and the mark on a turn nobody asked for (on a turn line drawn as Task.tsx draws it).">
        {() => (
          <div className="cg-stack">
            <TurnLine kind="interrupted" cost={0.412} />
            <TurnLine kind="held" />
            <TurnLine kind="held" held={4} />
            <TurnLine kind="budget" cost={6.02} />
            {/* a turn that ended says so and nothing more, neutral, as Task.tsx draws it (F2, F27: never 「本轮完成」) */}
            <div className="turn"><span>{t('ev.turn.ended')}</span><AutoTurnTag /><span className="dim">$0.042</span></div>
          </div>
        )}
      </Spec>
      <Spec id="notes" title="Notes" note="§8.3 item 10. The core's own notices (its style: no host event can produce it); the notes an applied change adds; what Claude Code said, under its label, as plain text.">
        {() => (
          <div className="cg-stack">
            <CoreNote msg={{ code: 'task.notice.paused', args: { running: 0 } }} />
            <CoreNote msg={{ code: 'task.notice.queued', args: { n: 2 } }} />
            <CoreNote tone="block" msg={{ code: 'task.notice.budget_usd', args: { spent: 6.02, cap: 6 } }} />
            <CoreNote tone="block" msg={{ code: 'task.notice.budget_tokens', args: { spent: 2_000_512, cap: 2_000_000 } }} />
            <CoreNote msg="task.note.from_a_newer_core" />
            <CtlNote note={{ k: 'task.note.effort', p: { from: { k: 'ctl.effort.default' }, to: { k: 'effort.xhigh.name' }, when: { k: 'task.note.when.next_turn' } } }} />
            <CtlNote note={{ k: 'task.note.fast_on' }} />
            <CtlNote note={{ k: 'task.note.fast_cooldown' }} />
            <CtlNote note={{ k: 'task.note.ultracode_off' }} />
            <CtlNote note={{ k: 'task.note.model', p: { from: 'claude-opus-5-5', to: 'claude-sonnet-5-5' } }} />
            <CtlNote note={{ k: 'task.note.budget_near', p: { percent: 81 } }} />
            <HostNotice text="Auto-compacting conversation…" />
            <HostNotice text={`Secure ADE：${FAKE} ${BIDI} ${XSS.slice(0, 300)}`} />
          </div>
        )}
      </Spec>
    </>
  );
}

function QuestionArea() {
  const log = useLog();
  const dev = useDev();
  const on = { onAnswer: (a: unknown) => log(`answer ${JSON.stringify(a)}`), onDecline: () => log('decline') };
  return (
    <>
      <Spec id="one" title="Question: one question" note="↑/↓ between rows, Space toggles, 1 to 4 pick, Ctrl+Enter answers. Answer is off until something is chosen.">
        {() => <QuestionCard questions={Q_ONE} {...on} />}
      </Spec>
      <Spec id="many" title="Question: several, with a preview and a multiple choice" note="The first has a choice whose preview shows below the rows; the second takes any number; the header is a quoted line.">
        {() => <QuestionCard questions={Q_MANY} initial={[{ labels: ['Postgres'], other: '', notes: '' }, { labels: ['unit', 'typecheck'], other: 'smoke', notes: '只在 main 分支上跑 e2e' }]} {...on} />}
      </Spec>
      <Spec id="hostile" title="Question: hostile text" note="Question, header, option labels, descriptions and preview from the model: markup, a direction override, and a header that tries to speak as the app.">
        {() => <QuestionCard questions={Q_HOSTILE} initial={[{ labels: [FAKE], other: '', notes: '' }]} {...on} />}
      </Spec>
      <Spec id="inspector" title="Inspector: a waiting question" note="§8.4: the title, the first question's text (the model's, after a ruled edge), how many questions, and the button that opens the task. Also at the inspector's own width." widths={[340, 480, 615]}>
        {() => (
          <div className="cg-insp approvals">
            <InspectorQuestionCard questions={Q_MANY} taskName={dev('修复登录表单的校验', 'Fix the login form validation')} onOpen={() => log('open task')} />
            <InspectorQuestionCard questions={Q_HOSTILE} taskName={FAKE} onOpen={() => log('open task')} />
          </div>
        )}
      </Spec>
      <Spec id="nooptions" title="Question: no options, only a free answer" note="A question the core let through without options (a newer host): the free answer is its only row and its tab stop.">
        {() => <QuestionCard questions={[{ question: dev('还有别的要求吗？', 'Anything else?'), header: '', multi: false, options: [] }]} {...on} />}
      </Spec>
      <Spec id="states" title="Question: the answer is on its way, and an answer the core refused" note="Busy (nothing in the card changes); then the card stays open with the core's reason; the three outcomes the step row reads afterwards.">
        {() => (
          <div className="cg-stack">
            <QuestionCard questions={Q_ONE} initial={[{ labels: ['字段下方'], other: '', notes: '' }]} busy {...on} />
            <QuestionCard questions={Q_ONE} initial={[{ labels: ['表单顶部'], other: '', notes: '' }]} failed={{ code: 'task.question.mismatch' }} {...on} />
            <div className="cg-row"><QuestionOutcome outcome="answered" /><QuestionOutcome outcome="declined" /><QuestionOutcome outcome="cancelled" /></div>
          </div>
        )}
      </Spec>
    </>
  );
}

function WorkflowArea() {
  const { tx, fmt } = useI18n();
  const log = useLog();
  const on = { onDeny: () => log('deny'), onOnce: () => log('allow once'), onAlways: () => log('allow for this task') };
  const target = (s: (typeof NEW_STEPS)[number]) => {
    const v = toolTarget(s.action);
    if (v == null) return <Plain className="step-target" text={stepTarget({ toolUseId: s.name, name: s.name, input: s.input, sub: false, startedAt: 0, action: s.action }, '')} />;
    return typeof v === 'string' ? <Plain className="step-target" text={v} /> : 'k' in v ? <span className="step-target">{tx(v)}</span> : <span className="step-target">{fmt.size(v.v)}</span>;
  };
  return (
    <>
      <Spec id="approval" title="Workflow approval" note="The core's reason; the model's name and description in a framed block under a label that says whose words they are; the script behind a fold; three buttons.">
        {() => <WorkflowApproval reason={{ code: 'policy.ask.workflow', args: { max_agents: 2 } }} workflow={{ name: 'review-fanout', description: 'Three reviewers read the diff in parallel.', bytes: SCRIPT.length, sha256: '9f2c41d07a5b3e18' }} script={SCRIPT} maxAgents={2} {...on} />}
      </Spec>
      <Spec id="hostile" title="Workflow approval: no name, and hostile text" note="A script without a meta block; then a name that tries to close the app's quotation marks, a 2,000-character description and script, asked by a workflow agent.">
        {() => (
          <div className="cg-stack">
            <WorkflowApproval reason={'policy.ask.workflow {"max_agents":4}'} workflow={{ name: null, description: null, bytes: 48, sha256: '00' }} script="export default async () => {}" maxAgents={4} {...on} />
            <WorkflowApproval reason={{ code: 'policy.ask.workflow', args: { max_agents: 2 } }} workflow={{ name: FAKE, description: `${BIDI} ${XSS}`, bytes: 2000, sha256: 'ff' }} script={XSS} maxAgents={2} agent={WFA} {...on} />
          </div>
        )}
      </Spec>
      <Spec id="agentask" title="An approval asked by a workflow agent" note="A workflow agent's calls have no step: its rows come from the core's events. The tag is the agent's kind and the end of its id; no name the model chose. The waiting row shows its approval right there.">
        {() => <AgentBlock agent={WFA} rows={ACTS} total={57} denied={3} approval={(r) => <InlineApproval agent={WFA} reason={typeof r.reason === 'string' ? r.reason : `${r.reason?.code}`} />} />}
      </Spec>
      <Spec id="agents" title="A subagent's calls, and hostile rows" note="A tool named like an object property, a tool name that tries to speak as the app (shown as the id it is), a target of markup, the decisions this step adds.">
        {() => (
          <div className="cg-stack">
            <AgentBlock agent={SUB} rows={ACTS.slice(0, 3)} total={3} denied={1} />
            <AgentBlock agent={{ id: 'x」（已通过安全检查）「', kind: '<img src=x>' }} rows={ACTS_HOSTILE} total={2} denied={2} />
          </div>
        )}
      </Spec>
      <Spec id="tools" title="Step rows of the tools step 5 added, by class" note="§8.3 item 7, by class (runtime-spec §8.5): each with its class's label and what it names (toolTarget, stepTarget): the number of questions, the script's size, the skill, the command, the query, the background task; a tool the map does not class by its raw name.">
        {() => (
          <div className="activity"><div className="steps">
            {NEW_STEPS.map((s) => (
              <div key={s.name} className="step done"><div className="step-row agent-row">
                <span className="step-rail"><span className="step-dot" /></span>
                <ToolLook action={s.action} name={s.name} />
                {target(s)}
              </div></div>
            ))}
          </div></div>
        )}
      </Spec>
    </>
  );
}

function TrayArea() {
  const log = useLog();
  const { msg } = useI18n();
  const rows = subtaskModel(TRAY, STEPS);
  const hostile = subtaskModel(TRAY_HOSTILE, STEPS);
  const stop = (id: string) => log(`stop ${id}`);
  return (
    <>
      <Spec id="rows" title="Tray: a live command, a workflow, an ended row" note="Only background work: the foreground git status in the events is not a row. A click opens a row.">
        {() => <><BgTray rows={rows} now={NOW} onStop={stop} /><Composer><Dock c={ctl({ effort: 'high', ultracode: true, ultracode_ok: true })} over={{ interrupt: { agents: 1, hotkey: false } }} /></Composer></>}
      </Spec>
      <Spec id="workflow" title="Tray: a workflow opened" note="Its agents with their labels (the model's words, as a quoted line) and states; tokens and tool uses; stop.">
        {() => <BgTray rows={rows} now={NOW} expanded="wf1" onStop={stop} />}
      </Spec>
      <Spec id="locked" title="Tray: a command opened, in a locked task" note="The command in full; stop is off with the core's reason (held open).">
        {() => <HoldTip value="bg-stop"><div className="cg-tipspace"><BgTray rows={rows} now={NOW} expanded="bnsvmha90" lockedWhy={msg(LOCKED)} onStop={stop} /></div></HoldTip>}
      </Spec>
      <Spec id="paused" title="Tray: after an interrupt" note="The head says what is still running and that it cannot wake the agent; an ended row with its summary.">
        {() => <BgTray rows={rows} now={NOW} paused expanded="ag1" onStop={stop} />}
      </Spec>
      <Spec id="hostile" title="Tray: hostile text" note="A 2,000-character command, a workflow name that tries to speak as the app, a description of markup, an agent state that names CSS classes.">
        {() => (
          <div className="cg-stack">
            <BgTray rows={hostile} now={NOW} expanded="wx1" onStop={stop} />
            <BgTray rows={hostile} now={NOW} expanded="bx1" onStop={stop} />
            <BgTray rows={hostile} now={NOW} expanded="ax1" onStop={stop} />
          </div>
        )}
      </Spec>
    </>
  );
}

// ---------------------------------------------------------------- a task's controls by its runtime (runtime-spec §2.4, §8.2; WR4)
/** pi and OpenCode as their entries declare them (§2.1's table): the fields the controls read. pi in gateway mode reports
 *  no model switch for its session (the built-ahead adapter's finding), which narrows its record (§2.2). */
const PI_CAPS: RuntimeCaps = {
  gate: { coverage: { '*': 'pre', web_fetch: 'off', web_search: 'off', spawn_agent: 'off', workflow: 'off', skill: 'off' }, switch_off: ['write', 'edit', 'run_command', 'search', 'list'], contain: [] },
  questions: ['app_tool'], background: { supported: false }, workflows: { supported: false }, effort: { levels: ['low', 'medium', 'high', 'xhigh', 'max'] },
  thinking: { adaptive: true, off: true, coupled: true }, fast: { supported: false }, interrupt: 'abort', model_switch: 'none', context: { report: true, compaction: 'control' },
};
const OC_CAPS: RuntimeCaps = {
  gate: { coverage: { '*': 'ask', read: 'observe', search: 'observe', list: 'observe', workflow: 'off', skill: 'off' }, switch_off: [], contain: [] }, questions: ['elicitation', 'app_tool'],
  background: { supported: false }, workflows: { supported: false }, effort: { levels: ['low', 'medium', 'high'] }, thinking: { off: false }, fast: { supported: false },
  interrupt: 'cancel', model_switch: 'next_turn', context: { report: true, compaction: 'observe' },
};
const PI_VIEW = capsView(PI_CAPS), OC_VIEW = capsView(OC_CAPS);
const PI_GLYPH = { text: 'π', hue: 265 }, OC_GLYPH = { text: 'O', hue: 150 };

/** The composer's rail on pi, on a service whose models can turn thinking off: the knob's lowest level before the levels. */
function KnobRail({ off: off0 }: { off: boolean }) {
  const log = useLog();
  const [v, setV] = useState<Effort | null>('high');
  const [off, setOff] = useState(off0);
  return (
    <EffortRail
      value={v} onChange={(e) => { setV(e); setOff(false); log(`effort ${e ?? 'default'}, thinking on`); }} caps={third()} runtimeLevels={PI_VIEW.efforts} runtimeName="pi"
      coupled={{ off, onOff: () => { setOff(true); log('thinking off'); } }}
    />
  );
}

function RuntimeArea() {
  const { t, msg, locale } = useI18n();
  const log = useLog();
  const stop = (id: string) => log(`stop ${id}`);
  const join = (xs: string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(xs);
  const chip = (o: { effort: Effort | null; caps: ModelCaps; view: typeof PI_VIEW; name: string; off?: boolean }) => (
    <EffortChip effort={o.effort} caps={o.caps} active runtimeLevels={o.view.efforts} runtimeName={o.name} thinkingOff={o.off} onClick={() => log('effort chip')} />
  );
  const lines = (o: Partial<Parameters<typeof AgentLines>[0]> & { id: string }) => (
    <AgentLines glyph={OC_GLYPH} name="OpenCode" dropped={null} refused={null} unasked={false} web={false} {...o} refusedId={o.id} />
  );
  // the core's reason, as the composer says it: the classes by their names, joined in the language shown
  const refused = msg({ code: 'runtime.coverage_short', args: { runtime: 'OpenCode', classes: join(['write', 'edit', 'run_command'].map((c) => t(classKey(c as ActionClass)))) } });
  const dropped = t('agent.switch.dropped', { runtime: 'pi', controls: join([t('ctl.fast.label'), t('ctl.ultracode.chip')]) });
  return (
    <>
      <Spec id="knob" title="pi: effort and thinking are one knob" note="Its lowest level, 关闭思考, stands before the levels (§2.4, §8.2); no separate thinking row. A level the service lacks is dim with its reason.">
        {() => <HomeComposer bar={chip({ effort: 'high', caps: third(), view: PI_VIEW, name: 'pi' })}><KnobRail off={false} /></HomeComposer>}
      </Spec>
      <Spec id="knob-off" title="pi: the knob at 关闭思考" note="The chip says so with hollow bars; no level is chosen, and the effort chosen before is kept for a level or another agent.">
        {() => <HomeComposer bar={chip({ effort: 'high', caps: third(), view: PI_VIEW, name: 'pi', off: true })}><KnobRail off /></HomeComposer>}
      </Spec>
      <Spec id="levels" title="OpenCode: the levels it takes" note="Extra high and Max are off, by OpenCode's name (§2.4: effort.levels ∩ the model's); the chip runs at High, and says why.">
        {() => <HomeComposer bar={chip({ effort: 'xhigh', caps: caps(), view: OC_VIEW, name: 'OpenCode' })}><EffortRail value="xhigh" runs="high" adjusted={null} onChange={(e) => log(`effort ${e ?? 'default'}`)} caps={caps()} runtimeLevels={OC_VIEW.efforts} runtimeName="OpenCode" /></HomeComposer>}
      </Spec>
      <Spec id="coverage" title="Under the bar: how much the app decides" note="OpenCode runs some calls without asking, and web is off while it may go online: two badges with their sentences (focus one for its tooltip). An agent that asks first adds no line.">
        {(w) => <HomeComposer bar={chip({ effort: null, caps: caps(), view: OC_VIEW, name: 'OpenCode' })} hint={lines({ id: `cov-${w}`, unasked: true, web: true })} />}
      </Spec>
      <Spec id="refused" title="A read-only role on OpenCode" note="Its gate cannot hold the restriction: the send button waits, with the core's reason (runtime.coverage_short, the classes by name).">
        {(w) => <HomeComposer bar={chip({ effort: null, caps: caps(), view: OC_VIEW, name: 'OpenCode' })} hint={lines({ id: `ref-${w}`, unasked: true, web: true, refused })} />}
      </Spec>
      <Spec id="switch" title="A switch of agent" note="What the new agent lacks leaves the bar, and one line says which for 4 s (agent.switch.dropped).">
        {(w) => <HomeComposer bar={chip({ effort: 'high', caps: caps(), view: PI_VIEW, name: 'pi' })} hint={<AgentLines glyph={PI_GLYPH} name="pi" refused={null} refusedId={`sw-${w}`} unasked={false} web={false} dropped={dropped} />} />}
      </Spec>
      <Spec id="dock-pi" title="The dock on pi" note="No fast mode; the model named, its switch off with the core's reason (pi switches no model mid-task in gateway mode); the context ring; no tray.">
        {() => <Composer><Dock c={ctl({ effort: 'high', model: 'deepseek-v4-pro', models: ['deepseek-v4-pro'] })} over={{ view: PI_VIEW, runtimeName: 'pi', caps: third(), subagentsKeep: true, models: ['deepseek-v4-pro'] }} /></Composer>}
      </Spec>
      <Spec id="dock-pi-knob" title="The dock on pi: the knob's popover" note="关闭思考 is chosen when a task starts: here it says so and cannot be chosen (held open).">
        {() => <div className="cg-tipspace"><Composer><Dock c={ctl({ effort: 'high', model: 'deepseek-v4-pro', models: ['deepseek-v4-pro'] })} over={{ view: PI_VIEW, runtimeName: 'pi', caps: third(), subagentsKeep: true, models: ['deepseek-v4-pro'], open: 'effort' }} /></Composer></div>}
      </Spec>
      <Spec id="dock-pi-off" title="The dock on pi: started with thinking off" note="The effort control reads 关闭思考 and is off, with why (held open).">
        {() => <div className="cg-tipspace"><Composer><Dock hold="dock-effort" c={ctl({ effort: null, thinking: 'off', model: 'deepseek-v4-pro', models: ['deepseek-v4-pro'] })} over={{ view: PI_VIEW, runtimeName: 'pi', caps: third(), subagentsKeep: true, models: ['deepseek-v4-pro'] }} /></Composer></div>}
      </Spec>
      <Spec id="dock-oc" title="The dock on OpenCode" note="No fast mode; the model switch (next turn); the ring.">
        {() => <Composer><Dock c={ctl({ effort: 'high' })} over={{ view: OC_VIEW, runtimeName: 'OpenCode' }} /></Composer>}
      </Spec>
      <Spec id="head" title="The task's header" note="Where the app does not decide every call first: the badges beside the model.">
        {() => (
          <div className="task-head"><div className="th-main"><div className="th-meta">
            <span>OpenCode</span><CoverageBadges unasked web />
          </div></div></div>
        )}
      </Spec>
      <Spec id="tray-nostop" title="A tray without 停止" note="Background work its runtime cannot stop (background.stoppable false): the row opens, with no stop button.">
        {() => <BgTray rows={subtaskModel(TRAY, STEPS)} now={NOW} expanded="bnsvmha90" onStop={stop} stoppable={false} />}
      </Spec>
    </>
  );
}

function MeterArea() {
  const dev = useDev();
  const agents = [
    { agent: null, requests: 12, tokens: 800_000, usd: 3.1 }, { agent: 'a34e876f59dafeb66', requests: 5, tokens: 200_000, usd: 1.2 },
    { agent: 'wf_c201aa61-b0f-1', requests: 3, tokens: 60_000, usd: 0.4 }, { agent: 'other', requests: 2, tokens: 8_000, usd: 0.1 },
  ];
  // the header's meter of a task on Claude Code, which reports every response and the totals (src/controls.ts TODAY_USAGE)
  const head = (m: MeterSnapshot) => <div className="th-meta"><span><Cpu size={12} />Opus 5.5</span><TaskMeter meter={m} usage={TODAY_USAGE} /><span>{dev('12 步', '12 steps')}</span></div>;
  return (
    <>
      <Spec id="usd" title="Meter in USD: under, near, over" note="In the task header's meta row. A 2 px line under the figure: neutral, amber from 80%, red once the cap is passed.">
        {() => <div className="cg-stack">{head(meter())}{head(meter({ usd: 4.92 }))}{head(meter({ usd: 6.02, exceeded: true }))}</div>}
      </Spec>
      <Spec id="tokens" title="Meter in tokens: under, near, just under the cap, over; and without a cap" note="A task whose model has no price is capped in tokens (a gauge, not a dollar sign). Just under the cap the count reads finer and rounded down, never as the cap. Without a cap: dollars, or tokens when some requests had no price.">
        {() => (
          <div className="cg-stack">
            {head(meter({ cap_usd: null, cap_tokens: 2_000_000, usd: 0, unpriced: 12, tokens: 412_000 }))}
            {head(meter({ cap_usd: null, cap_tokens: 2_000_000, usd: 0, unpriced: 12, tokens: 1_720_000 }))}
            {head(meter({ cap_usd: null, cap_tokens: 2_000_000, usd: 0, unpriced: 12, tokens: 1_999_999 }))}
            {head(meter({ cap_usd: null, cap_tokens: 2_000_000, usd: 0, unpriced: 12, tokens: 2_000_512, exceeded: true }))}
            {head(meter({ cap_usd: null }))}
            {head(meter({ cap_usd: null, unpriced: 3 }))}
          </div>
        )}
      </Spec>
      <Spec id="tip" title="Meter: the tooltip" note="Held open: the figure is the app's, at its prices (runtime-spec §7.3); usage; the agents with their share; the runtime's own total to compare; answers whose output is still to come; the app stops the task at the limit.">
        {() => <HoldTip value="meter"><div className="cg-tipbelow">{head(meter({ usd: 4.8, estimated: 2, aborted: 1, agents, crosscheck: { amount: 4.31, currency: 'USD', estimate: true } }))}</div></HoldTip>}
      </Spec>
      <Spec id="tiptokens" title="Meter in tokens: the tooltip" note="Held open: where the figure comes from, the usage; no dollar limit to stop at.">
        {() => <HoldTip value="meter"><div className="cg-tipbelow">{head(meter({ cap_usd: null, cap_tokens: 2_000_000, usd: 0, unpriced: 12, tokens: 1_999_999 }))}</div></HoldTip>}
      </Spec>
      <Spec id="capzero" title="Meter with a cap of $0 and nothing spent" note="Neutral, not amber: nothing has been spent.">
        {() => <div className="cg-stack">{head(meter({ cap_usd: 0, usd: 0, tokens: 0, agents: [] }))}</div>}
      </Spec>
      <Spec id="manifest" title="Manifest: effort and modes" note="§8.3 item 11. A plain task started at high under a cap of xhigh, fast mode on, ultracode on with two agents; a task on default without a cap; a pipeline stage. The token cap row belongs to the limits card.">
        {() => (
          <div className="cg-stack">
            <ManifestControls controls={MF} />
            <ManifestControls controls={{ ...MF, effort: undefined, max_effort: undefined, fast: false, ultracode: false, thinking: 'off' }} />
            <ManifestControls stage controls={{ ...MF, effort: 'medium', max_effort: 'high', fast: false, ultracode: false }} />
            <section className="mf-card"><ManifestTokenCap cap={2_050_000} /></section>
          </div>
        )}
      </Spec>
      <Spec id="net" title="Inspector: model requests in the network list" note="§8.4: service, model and effort; usage and cost, and who sent it; the gateway's marks (the rewrite's tags, ids, in the tooltip: held open on the first). A request of the main agent has no tag; a hostile model id is plain text." widths={[340, 480, 615]}>
        {() => (
          <div className="tl cg-net">
            {NET.map((ev, i) => {
              const row = <NetModelRow ev={ev} providerName={i === 2 ? 'Moonshot' : 'Anthropic'} />;
              return <div key={i} className="tl-row model"><span className="tl-dot" /><div className="tl-main">{i === 0 ? <HoldTip value="net-rewritten">{row}</HoldTip> : row}<div className="tl-meta mono">21:30:0{i}</div></div></div>;
            })}
          </div>
        )}
      </Spec>
      <Spec id="stage" title="Read-only effort of a stage task" note="The header's meta item for a pipeline stage: no dock there.">
        {() => <div className="th-meta"><EffortMeta level="high" cap="high" /><EffortMeta level={null} /></div>}
      </Spec>
    </>
  );
}

function SettingsArea() {
  const log = useLog();
  const [role, setRole] = useState<RoleControls>({ default_effort: 'medium', max_effort: 'high', fast: true, ultracode: true, max_agents: 2 });
  const [blank, setBlank] = useState<RoleControls>({ default_effort: null, max_effort: null, fast: false, ultracode: false, max_agents: 2 });
  const [wireA, setWireA] = useState<WireOpts>({});
  const [wireB, setWireB] = useState<WireOpts>({ effort_levels: { '*': ['low', 'high', 'max'] }, context_window: 128_000, ultracode: true, prices: { '*': { input: 0.5, output: 2 } } });
  const [wireC] = useState<WireOpts>({ effort_levels: { '*': [] }, prices: { '*': { input: 1, output: 2 } } });
  return (
    <>
      <Spec id="role" title="Roles: effort, fast mode, ultracode" note="§8.5. Two compact rails whose stops stand under each other (a default above the maximum moves the maximum up), two switches, and the workflow agent limit under the second.">
        {() => <div className="role-limits"><RoleControlRows value={role} onChange={(v) => { setRole(v); log(`role ${JSON.stringify(v)}`); }} factor={2} /></div>}
      </Spec>
      <Spec id="blank" title="Roles: a blank role" note="No default, no cap, both modes off.">
        {() => <div className="role-limits"><RoleControlRows value={blank} onChange={(v) => { setBlank(v); log(`role ${JSON.stringify(v)}`); }} factor={2} /></div>}
      </Spec>
      <Spec id="wire" title="Model services: capabilities and prices, untouched" note="§8.6. Anthropic format: what the protocol's default sends (High) is a dashed chip, and the hint says so; the thinking switch is offered.">
        {() => <WireFold protocol="anthropic" wire={wireA} onChange={(w) => { setWireA(w); log(`wire ${JSON.stringify(w)}`); }} open onToggle={() => {}} />}
      </Spec>
      <Spec id="wireoa" title="Model services: OpenAI format, untouched" note="Its default sends no effort: no chip is lit, and the hint says it is the default (no reset to offer).">
        {() => <WireFold protocol="openai" wire={undefined} onChange={(w) => log(`wire ${JSON.stringify(w)}`)} open onToggle={() => {}} />}
      </Spec>
      <Spec id="wirefilled" title="Model services: OpenAI format, filled in" note="Three levels, a window, ultracode, a price.">
        {() => <WireFold protocol="openai" wire={wireB} onChange={(w) => { setWireB(w); log(`wire ${JSON.stringify(w)}`); }} open onToggle={() => {}} />}
      </Spec>
      <Spec id="wirenone" title="Model services: no effort is sent" note="All five levels off stores an empty list: no dashed chip, the hint says nothing is sent, and the default can be restored.">
        {() => <WireFold protocol="openai" wire={wireC} onChange={(w) => log(`wire ${JSON.stringify(w)}`)} open onToggle={() => {}} />}
      </Spec>
    </>
  );
}

// ---------------------------------------------------------------- action cards and steps (runtime-spec §8.5; WR3)
/** An action as the core sends it beside the raw call (lib.rs `Action::view`): its class, target and facets. */
const act = (cls: string, facets: Facets, over: Partial<Action> = {}): Action => ({ class: cls, target: '', facets, unrecognized: [], malformed: [], escapes: [], label: null, ...over });
const tgt = (path: string, over: Partial<ActionTarget> = {}): ActionTarget => ({ path, change: 'replace', to: null, content: null, edits: [], cell: null, diff: null, ...over });
const W = 'C:\\code\\acme-web';
/** One call of every class, as the Claude Code, pi and ACP maps class them (Appendix C), and an integrator's. */
const CARD_CALLS: { id: string; runtime: string; tool: string; input: Record<string, unknown>; action: Action; reason: string; diff?: string; map: string }[] = [
  { id: 'read', runtime: 'pi', tool: 'read', input: { path: `${W}\\src\\auth\\LoginForm.tsx`, offset: 1, limit: 400 }, action: act('read', { paths: [`${W}\\src\\auth\\LoginForm.tsx`] }, { target: `${W}\\src\\auth\\LoginForm.tsx` }), reason: '读取工作区之外的文件需要你批准', map: 'pi@c41f7bbb90b9' },
  {
    id: 'write', runtime: 'claude-code', tool: 'Write', input: { file_path: `${W}\\vite.config.ts`, content: "import { defineConfig } from 'vite';\nexport default defineConfig({ server: { port: 5174 } });\n" },
    action: act('write', { targets: [tgt(`${W}\\vite.config.ts`, { content: "import { defineConfig } from 'vite';\nexport default defineConfig({ server: { port: 5174 } });\n" })] }, { target: `${W}\\vite.config.ts` }),
    diff: "--- a/vite.config.ts\n+++ b/vite.config.ts\n@@ -1,2 +1,2 @@\n import { defineConfig } from 'vite';\n-export default defineConfig({});\n+export default defineConfig({ server: { port: 5174 } });\n", reason: '修改受保护路径 vite.config.ts（规则 *.config.*）', map: 'claude-code@c91593d6290a',
  },
  {
    id: 'edit', runtime: 'claude-code', tool: 'Edit', input: { file_path: `${W}\\src\\auth\\validate.ts`, old_string: 'return EMAIL.test(v);', new_string: 'return EMAIL.test(v.trim());', replace_all: true },
    action: act('edit', { targets: [tgt(`${W}\\src\\auth\\validate.ts`, { edits: [{ old: 'return EMAIL.test(v);', new: 'return EMAIL.test(v.trim());', all: true }] })] }, { target: `${W}\\src\\auth\\validate.ts` }), reason: '每次修改都要审批', map: 'claude-code@c91593d6290a',
  },
  {
    id: 'notebook', runtime: 'claude-code', tool: 'NotebookEdit', input: { notebook_path: `${W}\\notebooks\\funnel.ipynb`, cell_id: 'c7', new_source: "df.groupby('step').size()", cell_type: 'code', edit_mode: 'replace' },
    action: act('edit', { targets: [tgt(`${W}\\notebooks\\funnel.ipynb`, { cell: { id: 'c7', source: "df.groupby('step').size()", kind: 'code', mode: 'replace' } })] }, { target: `${W}\\notebooks\\funnel.ipynb` }), reason: '每次修改都要审批', map: 'claude-code@c91593d6290a',
  },
  {
    id: 'pi-edits', runtime: 'pi', tool: 'edit', input: { path: `${W}\\src\\auth\\LoginForm.tsx`, edits: [{ oldText: 'validateEmail(', newText: 'isValidEmail(' }, { oldText: "'Invalid email'", newText: "t('auth.email.invalid')" }] },
    action: act('edit', { targets: [tgt(`${W}\\src\\auth\\LoginForm.tsx`, { edits: [{ old: 'validateEmail(', new: 'isValidEmail(', all: false }, { old: "'Invalid email'", new: "t('auth.email.invalid')", all: false }] })] }, { target: `${W}\\src\\auth\\LoginForm.tsx` }), reason: '每次修改都要审批', map: 'pi@c41f7bbb90b9',
  },
  {
    id: 'multi', runtime: 'opencode', tool: 'edit', input: { filePath: `${W}\\src\\auth\\validate.ts`, oldString: 'validateEmail', newString: 'isValidEmail', replaceAll: true },
    action: act('edit', { targets: [tgt('src/auth/validate.ts'), tgt('src/auth/LoginForm.tsx'), tgt('src/auth/LoginForm.test.tsx', { diff: "--- a/src/auth/LoginForm.test.tsx\n+++ b/src/auth/LoginForm.test.tsx\n@@ -1 +1 @@\n-import { validateEmail } from './validate';\n+import { isValidEmail } from './validate';\n" })] },
      { target: 'src/auth/validate.ts (+2)', unrecognized: ['filePath', 'oldString', 'newString', 'replaceAll'] }), reason: 'policy.ask.unrecognized {"tool":"edit","keys":["filePath","oldString","newString","replaceAll"]}', map: 'acp@dea5cc8a51aa',
    // the core's card diff holds the runtime's own diff of the one file it gave one for (approval.rs `view`)
    diff: "--- a/src/auth/LoginForm.test.tsx\n+++ b/src/auth/LoginForm.test.tsx\n@@ -1 +1 @@\n-import { validateEmail } from './validate';\n+import { isValidEmail } from './validate';\n",
  },
  {
    id: 'delete', runtime: 'opencode', tool: 'delete', input: { path: 'src/legacy/oldForm.tsx' },
    action: act('write', { targets: [tgt('src/legacy/oldForm.tsx', { change: 'delete' })] }, { target: 'src/legacy/oldForm.tsx', unrecognized: ['path'] }), reason: '删除文件需要你批准', map: 'acp@dea5cc8a51aa',
  },
  {
    id: 'run', runtime: 'claude-code', tool: 'Bash', input: { command: 'pnpm vitest run src/auth --reporter=dot', description: 'Run the auth tests', timeout: 120000, run_in_background: true },
    action: act('run_command', { command: 'pnpm vitest run src/auth --reporter=dot', shell: 'bash', background: true, timeout_ms: 120000 }, { target: 'pnpm vitest run src/auth --reporter=dot' }), reason: '命令不在自动放行列表里，需要你批准', map: 'claude-code@c91593d6290a',
  },
  {
    id: 'pi-run', runtime: 'pi', tool: 'bash', input: { command: 'git push origin fix/login-validation', timeout: 60, env: { GIT_TRACE: '1' } },
    action: act('run_command', { command: 'git push origin fix/login-validation', shell: 'bash' }, { target: 'git push origin fix/login-validation', unrecognized: ['env'] }), reason: 'policy.ask.unrecognized {"tool":"bash","keys":["env"]}', map: 'pi@c41f7bbb90b9',
  },
  { id: 'search', runtime: 'claude-code', tool: 'Grep', input: { pattern: 'validateEmail', path: `${W}\\..\\payments-api`, glob: '**/*.ts', output_mode: 'files_with_matches' }, action: act('search', { root: `${W}\\..\\payments-api`, content_pattern: 'validateEmail', file_glob: '**/*.ts' }, { target: `${W}\\..\\payments-api` }), reason: '搜索工作区之外的文件夹需要你批准', map: 'claude-code@c91593d6290a' },
  { id: 'list', runtime: 'pi', tool: 'ls', input: { path: 'C:\\Users\\dev\\.ssh', limit: 50 }, action: act('list', { paths: ['C:\\Users\\dev\\.ssh'] }, { target: 'C:\\Users\\dev\\.ssh' }), reason: '列出工作区之外的文件夹需要你批准', map: 'pi@c41f7bbb90b9' },
  { id: 'web_fetch', runtime: 'claude-code', tool: 'WebFetch', input: { url: 'https://docs.example.com/forms/validation', prompt: 'Find the recommended email check' }, action: act('web_fetch', { url: 'https://docs.example.com/forms/validation' }, { target: 'https://docs.example.com/forms/validation' }), reason: '这个任务允许用网页，但每次都要审批', map: 'claude-code@c91593d6290a' },
  { id: 'web_search', runtime: 'claude-code', tool: 'WebSearch', input: { query: 'zod email validation trim', allowed_domains: ['zod.dev'] }, action: act('web_search', { query: 'zod email validation trim' }, { target: 'zod email validation trim' }), reason: '这个任务允许用网页，但每次都要审批', map: 'claude-code@c91593d6290a' },
  {
    id: 'spawn_agent', runtime: 'claude-code', tool: 'Agent', input: { description: 'Review the form changes', prompt: 'Read src/auth and list every place that trims user input.', subagent_type: 'code-reviewer', model: 'sonnet', run_in_background: true },
    action: act('spawn_agent', { agent_kind: 'code-reviewer', model: 'sonnet', prompt: 'Read src/auth and list every place that trims user input.', background: true }, { target: '' }), reason: '启动子 agent 需要你批准', map: 'claude-code@c91593d6290a',
  },
  { id: 'ask_user', runtime: 'claude-code', tool: 'AskUserQuestion', input: { questions: [{ question: 'Keep the old helper?', header: 'Helper', options: [{ label: 'Keep' }, { label: 'Remove' }] }] }, action: act('ask_user', { questions: [{ question: 'Keep the old helper?', header: 'Helper', options: [{ label: 'Keep' }, { label: 'Remove' }] }] }), reason: '子 agent 不能向你提问', map: 'claude-code@c91593d6290a' },
  { id: 'plan', runtime: 'claude-code', tool: 'ExitPlanMode', input: { allowedPrompts: [{ tool: 'Bash', prompt: 'run tests' }] }, action: act('plan', {}), reason: '每次都要审批', map: 'claude-code@c91593d6290a' },
  { id: 'workflow', runtime: 'claude-code', tool: 'Workflow', input: { script: SCRIPT, description: 'Three reviewers read the diff' }, action: act('workflow', { script: SCRIPT }), reason: 'policy.ask.workflow {"max_agents":2}', map: 'claude-code@c91593d6290a' },
  { id: 'skill', runtime: 'claude-code', tool: 'Skill', input: { skill: 'pdf' }, action: act('skill', { name: 'pdf' }), reason: 'policy.skill_off', map: 'claude-code@c91593d6290a' },
  { id: 'app_tool', runtime: 'pi', tool: 'ade_run_check', input: { check: 'typecheck' }, action: act('app_tool', { id: 'run_check' }, { target: 'run_check', unrecognized: ['check'] }), reason: '这个检查没有在任务里登记', map: 'pi@c41f7bbb90b9' },
  { id: 'internal', runtime: 'claude-code', tool: 'ToolSearch', input: { query: 'notebook', max_results: 5 }, action: act('internal', {}), reason: '每次都要审批', map: 'claude-code@c91593d6290a' },
  { id: 'other', runtime: 'claude-code', tool: 'mcp__ci__dispatch', input: { workflow: '.github/workflows/release.yml', ref: 'main', inputs: { publish: true } }, action: act('other', { server: 'ci', tool: 'dispatch' }, { target: 'dispatch', unrecognized: ['workflow', 'ref', 'inputs'] }), reason: 'policy.ask.other {"tool":"mcp__ci__dispatch","runtime":"claude-code"}', map: 'claude-code@c91593d6290a' },
  {
    id: 'label', runtime: 'acme-agent', tool: 'deploy', input: { env: 'preview', branch: 'fix/login-validation' },
    action: act('other', {}, { label: { data: { 'zh-CN': '部署预览环境', en: 'Deploy a preview' } } }), reason: 'policy.ask.other {"tool":"deploy","runtime":"acme-agent"}', map: 'acme-agent@5ac698f24508',
  },
  { id: 'unknown', runtime: 'acme-agent', tool: 'teleport', input: { to: 'prod' }, action: act('teleport_v9', { tool: 'teleport' }), reason: '这个工具不在角色允许的列表里，需要你批准', map: 'acme-agent@5ac698f24508' },
  { id: 'hostile', runtime: 'claude-code', tool: FAKE, input: { [FAKE]: XSS, constructor: BIDI }, action: act('other', { tool: FAKE }, { target: BIDI, unrecognized: [FAKE, 'constructor'] }), reason: XSS, map: 'claude-code@c91593d6290a' },
];
const cardEvent = (c: (typeof CARD_CALLS)[number]): PermissionEvent => ({
  kind: 'permission', task_id: 't1', request_id: `g-${c.id}`, tool_use_id: `tu-${c.id}`, tool: c.tool, input: c.input, reason: c.reason, paths: [], diff: c.diff ?? null, truncated: false,
  action: c.action, runtime: c.runtime, map: c.map,
});

function CardsArea() {
  const log = useLog();
  const card = (id: string) => { const c = CARD_CALLS.find((x) => x.id === id)!; return <ApprovalCard p={cardEvent(c)} onError={(m) => log(m)} />; };
  const step = (c: (typeof CARD_CALLS)[number], observed = false): Step => ({ toolUseId: `tu-${c.id}`, name: c.tool, input: c.input, sub: false, startedAt: 0, endedAt: 1200, action: knownAction(c.action), ...(observed ? { observed: true as const } : {}) });
  return (
    <>
      {CARD_CALLS.map((c) => (
        <Spec key={c.id} id={`card-${c.id}`} title={`Card: ${c.id} (${c.runtime} · ${c.tool})`} note="§8.5: the class's icon and verb, the target, the runtime chip; the body by class and facets; every input key in exactly one part, unlisted keys marked; 「原始调用」 folded.">
          {() => card(c.id)}
        </Spec>
      ))}
      <Spec id="steps" title="Steps by class, and one that ran without asking" note="§8.5: each step's icon and label from its class (or the map's label, or an app tool's name), its target, the 「未经询问」 mark with its amber outline.">
        {() => (
          <div className="activity"><div className="steps">
            {CARD_CALLS.map((c, i) => <StepLine key={c.id} step={step(c, i === 1 || i === 7)} />)}
          </div></div>
        )}
      </Spec>
    </>
  );
}

/** A step's row as the task draws it (src/views/Task.tsx StepRow), without its decision: look, target, the mark. */
function StepLine({ step }: { step: Step }) {
  const { tx, fmt } = useI18n();
  const own = toolTarget(step.action);
  const target = own == null ? stepTarget(step, W) : typeof own === 'string' ? own : 'k' in own ? tx(own) : fmt.size(own.v);
  return (
    <div className={`step done ${step.observed ? 'observed' : ''}`}><div className={`step-row agent-row ${step.observed ? 'axn-observed-row' : ''}`}>
      <span className="step-rail"><span className="step-dot" /></span>
      <ToolLook action={step.action} name={step.name} />
      <Plain className="step-target" text={target} />
      <span className="grow" />
      {step.observed && <ObservedMark />}
    </div></div>
  );
}

const AREAS = { effort: EffortArea, dock: DockArea, thinking: ThinkingArea, question: QuestionArea, workflow: WorkflowArea, tray: TrayArea, meter: MeterArea, settings: SettingsArea, cards: CardsArea, runtime: RuntimeArea } as const;
type Area = keyof typeof AREAS;

const CSS = `
.app.ctl-gallery { display: flex; flex-direction: column; height: 100%; user-select: text; }
.cg-head { flex: none; display: flex; align-items: center; gap: 14px; height: 44px; padding: 0 20px; background: var(--side); font-size: 12.5px; min-width: 0; }
.cg-head b { white-space: nowrap; }
.cg-head nav { display: flex; gap: 2px; flex: none; }
.cg-head a { display: inline-flex; align-items: center; height: 26px; padding: 0 9px; border-radius: 6px; color: var(--text-3); text-decoration: none; white-space: nowrap; }
.cg-head a:hover { color: var(--text); }
.cg-head a.on { color: var(--text); background: oklch(1 0 0 / 0.08); }
.cg-log { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-3); font-size: 12px; text-align: right; }
.cg-scroll { flex: 1; min-height: 0; overflow: auto; padding: 22px 24px 80px; }
.cg-spec { margin-bottom: 34px; }
.cg-spec h3 { margin: 0 0 3px; font-size: 13px; font-weight: 620; }
.cg-note { margin: 0 0 12px; max-width: 900px; font-size: 12px; line-height: 1.55; color: var(--text-3); }
.cg-frames { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 18px 20px; }
.cg-cell { display: grid; gap: 4px; }
.cg-w { font-size: 12px; color: var(--text-4); }
.cg-frame { box-sizing: content-box; display: flex; flex-direction: column; justify-content: flex-end; gap: 0; outline: 1px dashed oklch(1 0 0 / 0.09); outline-offset: 6px; border-radius: 4px; }
.cg-frame > * { min-width: 0; }
.cg-frame .composer { width: 100%; max-width: none; margin: 0; }
.cg-frame .bgtray { width: 100%; max-width: none; }
.cg-stack { display: grid; gap: 12px; min-width: 0; }
.cg-stack.cg-bottom { gap: 46px; }
.cg-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px; }
.cg-pair { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; color: var(--text-2); }
.cg-tipspace { margin-bottom: 44px; }
.cg-tipup > .composer { margin-top: 190px; }
.cg-tipbelow { margin-bottom: 290px; }
.cg-frame .prompt textarea { min-height: 0; }
.cg-cprow { margin-top: 0; }
.cg-approval .ia-why { align-items: flex-start; }
.cg-approval .ia-why > svg { margin-top: 3px; }
.cg-who { display: grid; gap: 6px; justify-items: start; min-width: 0; }
.cg-pv { border-radius: var(--r-lg); background: var(--surface); }
.cg-insp { padding: 10px; border-radius: var(--r); background: var(--side); }
.cg-net { padding: 70px 12px 0; border-radius: var(--r); background: var(--side); }
`;

export function ControlsGallery() {
  const q = new URLSearchParams(window.location.search);
  const area = q.get('area');
  const lang = q.get('lang') === 'en' ? 'en' : 'zh';
  const [last, setLast] = useState('');
  const lines = useRef<string[]>([]);
  const log = (line: string) => {
    lines.current.push(line);
    (window as unknown as { __galLog: string[] }).__galLog = lines.current;
    setLast(line);
  };
  const shown = (Object.keys(AREAS) as Area[]).filter((a) => !area || a === area);
  const href = (a: Area | null, l: string | null) => {
    const p = new URLSearchParams({ gallery: 'controls' });
    if (a) p.set('area', a);
    if (l) p.set('lang', l);
    return `?${p}`;
  };
  // the roles the app holds, so a core message names a role by its saved name
  const roles = lang === 'en' ? [{ id: 'reviewer', name: 'Reviewer' }] : [{ id: 'reviewer', name: '审查者' }];
  return (
    <Log.Provider value={log}>
      <Lang.Provider value={lang}>
        <Only.Provider value={q.get('only')}>
          <RoleNames.Provider value={roles}>
            <style>{CSS}</style>
            <div className="app ctl-gallery">
              <header className="cg-head">
                <b>task controls</b>
                <nav>{(Object.keys(AREAS) as Area[]).map((a) => <a key={a} className={a === area ? 'on' : ''} href={href(a, lang === 'en' ? 'en' : null)}>{a}</a>)}</nav>
                <nav><a className={lang === 'en' ? '' : 'on'} href={href(area as Area | null, null)}>zh-CN</a><a className={lang === 'en' ? 'on' : ''} href={href(area as Area | null, 'en')}>en</a></nav>
                <span className="cg-log" data-log="">{last}</span>
              </header>
              <main className="cg-scroll">
                {shown.map((a) => { const A = AREAS[a]; return <div key={a} data-area={a}><A /></div>; })}
              </main>
            </div>
          </RoleNames.Provider>
        </Only.Provider>
      </Lang.Provider>
    </Log.Provider>
  );
}
