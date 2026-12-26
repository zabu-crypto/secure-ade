// Pure helpers for pipeline runs (流水线): status words, the one-line facts a card shows, which
// actions the core would take, and the layout model of the run's stage map. Everything here
// reads core facts from the run record; agent text is never interpreted. The only runtime imports
// are other pure modules (named with their extension), so Node's built-in type stripping loads
// this file directly (tests/run-info.test.mjs).
import type {
  Attempt, BaselineGap, Cause, Compare, EndReason, F2pCause, F2pIssue, FlagKind, Grade, Issue, PatchFlag, Retry, Run, RunFacts, StageKind, StageUse,
  Verify, Why,
} from './api';
import { refusalText } from './decide.ts';
import { reveal, strip } from './hidden.ts';
import type { Txt } from './i18n/types';

/** A cause and an issue as the window words them: the core's, and M6.5's, which no core sends yet (anti-laziness-spec
 *  §4.8, below the cut line). */
export type AnyCause = Cause | F2pCause;
export type AnyIssue = Issue | F2pIssue;

/** A task's or a run's name as the window shows it, wherever it does: the name can come from a
 *  plan item the planner wrote, so its invisible and direction-changing characters are marked
 *  (⟦U+…⟧), as model text is (W11). */
export const shownName = (name: string) => reveal(name)[0];

/** The most one run may spend, extra budget included. The core enforces it (pipeline.rs MAX_RUN_USD);
 *  the UI only uses it to bound what the budget boxes accept. */
export const MAX_RUN_USD = 50;

/** The most characters of a run's goal and of a rework note (pipeline.rs MAX_GOAL_CHARS). The core
 *  counts characters and refuses more; a box takes at most this many UTF-16 units, so never more
 *  characters than the core accepts. */
export const MAX_GOAL_CHARS = 4000;
/** The most characters of a run's name (pipeline.rs MAX_RUN_NAME_CHARS). */
export const MAX_RUN_NAME_CHARS = 100;
/** A role's name, summary and instructions, at most, in characters (roles.rs ROLE_NAME_CHARS,
 *  ROLE_SUMMARY_CHARS, ROLE_PROMPT_CHARS). */
export const ROLE_LIMITS = { name: 16, summary: 80, prompt: 4000 } as const;
/** Characters of the name a task or a run gets when the user leaves its name empty: the start of its
 *  prompt, goal or work item (defaultName), short enough for a row of the sidebar. */
export const DEFAULT_NAME_CHARS = 28;
/** The start of a text as a default name: each run of blanks and control characters one space, cut at
 *  DEFAULT_NAME_CHARS characters, never inside a surrogate pair. */
export const defaultName = (text: string) => [...text.replace(/[\s\p{Cc}]+/gu, ' ').trim()].slice(0, DEFAULT_NAME_CHARS).join('');

/** Run ids are `r-` and hex; commits are hex. Shown short. */
export const short = (commit: string | null | undefined) => (commit ?? '').slice(0, 7);

/** Order and Chinese names of the stages (pipeline.rs StageKind::ALL, zh()). */
export const STAGE_KINDS: StageKind[] = ['plan', 'implement', 'test', 'review'];
export const STAGE_NAME: Record<StageKind, string> = { plan: '方案', implement: '实现', test: '测试', review: '审查' };
/** Built-in role a stage gets unless another one that fits is picked (StageKind::default_role). */
export const STAGE_ROLE: Record<StageKind, string> = { plan: 'planner', implement: 'implementer', test: 'tester', review: 'reviewer' };

const DOING: Record<StageKind, string> = { plan: '正在出方案', implement: '正在实现', test: '正在写测试', review: '正在审查' };

export type RunTone = 'running' | 'attn' | 'ok' | 'fail' | 'idle';

/** What the run is doing, in a few words, and the orb it shows. */
export function runPhase(r: Run): { label: string; tone: RunTone } {
  const s = r.state;
  switch (s.kind) {
    case 'preparing': return { label: '正在准备工作区', tone: 'running' };
    case 'stage': {
      const kind = r.attempts.find((a) => a.n === s.attempt)?.kind ?? r.spec.stages[s.idx]?.kind ?? 'implement';
      return { label: DOING[kind], tone: 'running' };
    }
    case 'verifying': return { label: s.clean_room ? '净室复检中' : '内核检查中', tone: 'running' };
    case 'needs_you': {
      // An apply that did not happen says so wherever the run is listed (the compare page's lane
      // card too), not only on the run's own page (UI-11).
      const k = s.why.kind;
      if (k === 'plan_approval') return { label: s.retry ? '方案没交上来' : '方案等你批准', tone: 'attn' };
      if (k === 'apply_conflict') return { label: '应用时有冲突', tone: 'attn' };
      if (k === 'apply_failed') return { label: '应用没有完成', tone: 'attn' };
      return { label: '等你处理', tone: 'attn' };
    }
    case 'awaiting_decision': return { label: '等你决定', tone: 'attn' };
    case 'applying': return { label: '正在应用', tone: 'running' };
    case 'closing': return { label: '正在收尾', tone: 'running' };
    case 'closed': {
      const o = r.outcome;
      if (o?.kind === 'applied') return { label: o.forced ? '已强制应用' : '已应用', tone: 'ok' };
      if (o?.kind === 'kept_branch') return { label: '已保留为分支', tone: 'ok' };
      if (o?.kind === 'discarded' && o.by.startsWith('sibling:')) return { label: '已被取代', tone: 'idle' };
      return { label: '已放弃', tone: 'idle' };
    }
  }
}

/** What the window calls a kind of the core's (an issue, a cause, a flag, a `Why`): its words (`text`), step 6's kinds
 *  as a catalog descriptor (`tx`, rendered by the view in the language shown, anti-laziness-spec W2), or, for a kind it
 *  has no words for (a newer core's), the kind's own id, marked `generic`, which a view draws in mono in the attn
 *  tone. Such a kind is never read as one the window knows: an unknown cause is not a failed check (F14,
 *  anti-laziness-spec W0). */
export type Named = { text: string; generic?: true; tx?: undefined } | { tx: Txt; text?: undefined; generic?: undefined };
const generic = (kind: string): Named => ({ text: kind, generic: true });
/** A kind's words as a view shows them: the descriptor rendered with `tx`, else the text (or the generic id). */
export const namedText = (n: Named, tx: (d: Txt) => string): string => (n.tx ? tx(n.tx) : n.text);

/** The run waits on the user (amber everywhere). */
export const isWaiting = (r: Run) => r.state.kind === 'awaiting_decision' || r.state.kind === 'needs_you';
/** The core is working on it (aurora). */
export const isWorking = (r: Run) => ['preparing', 'stage', 'verifying', 'applying', 'closing'].includes(r.state.kind);

/** The core keeps a failed command's output in the same text as the reason (runs.rs failure_text:
 *  the reason, a line break, then up to 1500 characters the repository's code printed). The first
 *  line is the reason; the rest is output, untrusted and shown apart (UI-15). */
const splitError = (e: string): [string, string | null] => {
  const at = e.indexOf('\n');
  if (at < 0) return [e.trim(), null];
  const rest = e.slice(at + 1).replace(/^\s*\n|\s+$/g, '');
  return [e.slice(0, at).trim(), rest || null];
};

/** A stopped run's card title: what happened, in a few words. */
export function whyTitle(w: Why): string {
  switch (w.kind) {
    case 'budget': return '预算不够下一步了';
    case 'git_config_changed': return '仓库的 git 配置变了';
    case 'apply_conflict': return '应用时有冲突';
    case 'apply_failed': return '应用没有完成';
    case 'setup_failed': return '准备工作区失败';
    case 'start_failed': return '这一步没能启动';
    case 'verify_failed': return '内核检查没能运行';
    case 'keep_failed': return '保留为分支失败';
    case 'host_failed': return 'agent 进程意外退出了';
    case 'stopped': return '你停止了这次运行';
    case 'interrupted': return '这一步被中断了';
    case 'invariant': return '内核发现记录对不上';
    case 'baseline_unknown': return '有检查的基线没能确定';
    case 'scan_failed': return '这一步留下的改动还没检查';
    default: return '流水线停下来等你';
  }
}

/** Why a run stopped for the user: one line in plain Chinese (`text`, for a slot of one line), the
 *  core's own reason without the words the card's title already says (`reason`, for the card), and
 *  the output of a command that failed (`output`), which a card shows apart, folded and as plain
 *  text. error/detail/files are the core's words. A kind the window has no words for (a newer core's, and
 *  blocked until W2 words its card) is `generic`: its `reason` is the kind's id, which the card shows in mono. */
export function whyParts(w: Why, retry?: Retry): { text: string; reason: string | null; output: string | null; generic?: true } {
  const line = (text: string) => ({ text, reason: null, output: null });
  const failed = (prefix: string, e: string) => { const [why, output] = splitError(e); return { text: `${prefix}：${why}`, reason: why, output }; };
  switch (w.kind) {
    // With a retry the plan stage handed in nothing (pipeline.rs route): there is no plan to approve.
    case 'plan_approval': return line(retry ? '方案这一步没有交结果：可以再要一次方案、不要方案直接实现，或者自己写步骤' : '方案写好了，你批准后才开始实现');
    case 'interrupted': return line('应用重启时这一步正在进行，被中断了');
    case 'stopped': return line('你停止了这次运行');
    case 'host_failed': return line('agent 进程意外退出了');
    case 'budget': return line('剩下的预算不够下一步：追加一点预算再继续，或者直接收尾');
    case 'start_failed': return failed('这一步没能启动', w.error);
    case 'setup_failed': return failed('准备工作区失败', w.error);
    case 'verify_failed': return failed('内核检查没能运行', w.error);
    // CONF-07: a file was held while the core scanned the stage's tree; another try can work.
    case 'scan_failed': return failed('内核没能检查这一步留下的改动（可能有文件正被别的程序占用）', w.error);
    case 'keep_failed': return failed('保留为分支失败', w.error);
    case 'invariant': return failed('内核发现记录对不上，停了下来', w.detail);
    case 'git_config_changed': return line(`仓库的 git 配置变了（${w.files.join('、')}）：确认是你改的才能继续，否则保留或放弃`);
    case 'apply_conflict': return line(`应用时和项目文件夹里的改动冲突（${w.files.join('、')}）：处理后可以再应用，或者保留为分支`);
    case 'apply_failed': {
      // The core's own sentences (a second line names the folder holding what could not be put
      // back), not a command's output: the card shows them whole; a one-line slot shows the first.
      const [why] = splitError(w.error);
      return line(w.damaged.length ? `应用没有完成，有 ${w.damaged.length} 个文件没能恢复：${why}` : `应用没有完成，项目文件夹和之前一样：${why}`);
    }
    case 'baseline_unknown': return line(`有 ${w.checks.length} 个检查的基线没能确定（${w.checks.map((c) => c.id).join('、')}）：可以重新准备、不带这些检查继续，或者放弃`);
    default: { const kind = (w as { kind: string }).kind; return { text: `流水线停下来等你（${kind}）`, reason: kind, output: null, generic: true }; }
  }
}

/** Why a run stopped for the user, in one line (a card's slot): never the command output. */
export const whyText = (w: Why, retry?: Retry): string => whyParts(w, retry).text;

export const END_TEXT: Record<EndReason, string> = {
  submitted: '交了结果', no_submission: '没交结果就结束了', limit: '到了步数或花费上限', timeout: '超时',
  host_failed: 'agent 进程意外退出', user_stopped: '你停止了', interrupted: '被重启中断', start_failed: '没能启动',
};

export type IssueTone = 'block' | 'attn' | 'mute';
/** Said with a check environment that changed during a run (outside.rs run_sentence says the same):
 *  the files do not go back by themselves, and a run started later takes them as its start (A4-8). */
export const ENV_FILES_STAY = '这些文件不会自己变回去：不是你改的，就先把它们改回去或删掉，之后开始的运行会把它们现在的样子当成原本的样子';
/** The core's issues behind the grade (pipeline::grade), as one line each; an issue the window has no words for
 *  is its id, generic, in the attn tone (W0). Step 6's issues are the catalog's (anti-laziness-spec §2.3, §5.3): the
 *  unfinished parts left in the final change are red, the rest amber. `join` writes a list in the language shown. */
export function issueText(i: AnyIssue, join: (xs: readonly string[]) => string): Named & { tone: IssueTone } {
  switch (i.kind) {
    case 'gaps_remain': return { tx: { k: 'ev.issue.gaps_remain', p: { n: i.n } }, tone: 'block' };
    case 'gaps_accepted': return { tx: { k: 'ev.issue.gaps_accepted', p: { n: i.n } }, tone: 'attn' };
    case 'declared_open': return { tx: { k: 'ev.issue.declared_open', p: { n: i.n } }, tone: 'attn' };
    case 'needs_listed': return { tx: { k: 'ev.issue.needs_listed', p: { n: i.n } }, tone: 'attn' };
    case 'blocked_reported': return { tx: { k: 'ev.issue.blocked' }, tone: 'attn' };
    case 'unanchored_high': return { tx: { k: 'ev.issue.unanchored_high', p: { n: i.n } }, tone: 'attn' };
    case 'addressed_unchanged': return { tx: { k: 'ev.issue.addressed_unchanged', p: { n: i.n } }, tone: 'attn' };
    case 'test_count_dropped': return { tx: { k: 'ev.issue.test_count_dropped', p: { list: join(i.ids) } }, tone: 'attn' };
    case 'tests_dont_distinguish': return { tx: { k: 'ev.issue.tests_dont_distinguish' }, tone: 'attn' };
    case 'review_stale': return { text: '上一次审查要求修改，之后的改动没有再审查', tone: 'block' };
    case 'checks_dropped': return { text: `这次运行去掉了基线不确定的检查：${i.ids.join('、')}`, tone: 'attn' };
    case 'patch_too_large': return { text: `改动超过 ${Math.round(i.limit_bytes / (1024 * 1024))} MB：内核没有保存补丁，不能应用`, tone: 'block' };
    case 'checks_failed': return { text: `必须通过的检查没通过：${i.ids.join('、')}`, tone: 'block' };
    case 'regressed': return { text: `检查退步（基线通过，现在失败）：${i.ids.join('、')}`, tone: 'block' };
    case 'clean_room_failed': return { text: i.ids.length ? `净室复检没通过：${i.ids.join('、')}` : '最终的改动没有在净室里复检通过', tone: 'block' };
    case 'clean_room_setup_failed': return { text: '净室复检时准备命令失败', tone: 'block' };
    case 'review_blocking': return { text: `审查要求修改：${i.high} 个高${i.medium ? `、${i.medium} 个中` : ''}`, tone: 'block' };
    case 'review_missing': return { text: '没有覆盖最终改动的审查结论', tone: 'attn' };
    case 'findings_open': return { text: `审查提的问题还开着：${[i.medium ? `${i.medium} 个中` : '', i.low ? `${i.low} 个低` : ''].filter(Boolean).join('、')}`, tone: i.medium ? 'attn' : 'mute' };
    case 'rounds_exhausted': return { text: '自动返工的轮数用完了', tone: 'attn' };
    case 'budget_exhausted': return { text: '预算用完了', tone: 'attn' };
    case 'attempt_cap': return { text: `阶段任务数到了上限（${MAX_ATTEMPTS} 个）`, tone: 'attn' };
    case 'no_checks': return { text: '没有检查：结果没有经过测试', tone: 'attn' };
    case 'plan_skipped': return { text: '方案这一步没有交结果，直接开始了实现', tone: 'attn' };
    case 'disputes': return { text: `实现者对 ${i.n} 个测试有异议`, tone: 'attn' };
    case 'no_changes': return { text: '没有改动', tone: 'mute' };
    case 'tainted': return { text: '有内容来自网页', tone: 'attn' };
    // GP-01: what decides how the checks run changed during the run, where the patch does not show it.
    // The files stay as they are: a run started later takes them as its start and does not name them (A4-8).
    case 'check_env_changed': return { text: `检查环境在运行中被改动：${i.files.map((f) => reveal(f)[0]).join('、')}。${ENV_FILES_STAY}`, tone: 'block' };
    default: return { ...generic((i as { kind: string }).kind), tone: 'attn' };
  }
}

/** The grade's words. What the verdict card says under them is built from the run's facts
 *  (verdictFacts), never a fixed claim about checks or a review that may not exist (UI-08). */
export const GRADE: Record<Grade, { label: string; chip: string }> = {
  green: { label: '可以应用', chip: '可以应用' },
  amber: { label: '可以应用，有几项要你看', chip: '有几项要你看' },
  red: { label: '不建议应用', chip: '不建议应用' },
  empty: { label: '没有改动', chip: '没有改动' },
};

/** A patch over the core's limit has no stored bytes and can never be applied (check_apply), whatever
 *  its grade: the decision screen says that, not the grade's 「可以应用」. */
export const TOO_LARGE = { label: '不能应用：改动太大，只能保留为分支', chip: '太大，不能应用' };

/** The grade's words for this run, and the tone they are drawn in. */
export function gradeWords(r: { grade: Grade | null; issues: readonly Issue[] }): { label: string; chip: string; tone: Grade } {
  const g = r.grade ?? 'empty';
  if (g !== 'empty' && r.issues.some((i) => i.kind === 'patch_too_large')) return { ...TOO_LARGE, tone: 'red' };
  return { ...GRADE[g], tone: g };
}

/** A flag kind's name: step 4's words, and step 6's `evidence` (the escalate-mode hits of the final patch, one flag per
 *  path, anti-laziness-spec §2.3) by its catalog key. */
export const FLAG_NAME: Record<FlagKind['kind'], string | Txt> = {
  sensitive: '敏感文件', existing_test_changed: '改了原有测试', symlink: '符号链接', binary: '二进制', hidden_chars: '隐藏字符', large_diff: '超长改动',
  process_exit: '新增了结束进程的调用', wide_line: '很长的行，或含大段空白字符', evidence: { k: 'ev.flag.evidence' },
};
const asNamed = (n: string | Txt): Named => (typeof n === 'string' ? { text: n } : { tx: n });
/** A flag's name: FLAG_NAME's, or for a kind the window has no name for, its id, generic (W0). The flag still
 *  needs its tick before Apply, as every flag does (decide.ts ackPaths). */
export const flagName = (f: { kind: string }): Named => (Object.hasOwn(FLAG_NAME, f.kind) ? asNamed(FLAG_NAME[f.kind as FlagKind['kind']]) : generic(f.kind));

/** The flags that name lines of the new file. */
export type LineFlag = Extract<FlagKind, { lines: number[] }>;
/** What a row that holds hidden characters says (the diff draws them marked). */
const HIDDEN_ROW = '这一行有不可见、改变方向或会断行的字符，已标为 ⟦U+…⟧';
/** What a line flag says on each row it names (the row's tooltip in the diff); the evidence flag's lines work as the
 *  others' do (anti-laziness-spec §5.3). */
export const FLAG_ROW: Record<LineFlag['kind'], string | Txt> = {
  hidden_chars: HIDDEN_ROW,
  process_exit: '这一行新增了结束进程的调用：被检查的代码可以借它让检查报告通过，不管测试结果如何',
  wide_line: '这一行很长，或含大段空白字符：行尾的内容容易看漏',
  evidence: { k: 'ev.flag.evidence' },
};
const LINE_FLAGS: readonly string[] = Object.keys(FLAG_ROW);
const isLineFlag = (f: PatchFlag): f is { path: string } & LineFlag => LINE_FLAGS.includes(f.kind);
/** A diff row's tooltip: that the row holds hidden characters (it is drawn with them marked), and
 *  what the core's flags on its line say (`mark`, from flagRows), each sentence once: a flagged row
 *  that also holds a hidden character keeps its flag's words (AW4-10). */
export function rowTip(hidden: boolean, mark?: string): string | undefined {
  if (!hidden || mark?.includes(HIDDEN_ROW)) return mark ?? (hidden ? HIDDEN_ROW : undefined);
  return mark ? `${HIDDEN_ROW}；${mark}` : HIDDEN_ROW;
}
/** One flagged row of a file: its line in the new file, and what the flags on it say. */
export type RowMark = { line: number; why: string };
/** The lines a flag names, when it names any. */
export const flagLines = (f: PatchFlag): readonly number[] | null => (isLineFlag(f) ? f.lines : null);
/** Every flagged row of the patch, per path, each with what its flags say (two flags on one line say both); `tx`
 *  renders a flag whose words are the catalog's. */
export function flagRows(flags: readonly PatchFlag[], tx: (d: Txt) => string): Record<string, RowMark[]> {
  const at = new Map<string, Map<number, string[]>>();
  for (const f of flags) {
    if (!isLineFlag(f)) continue;
    const rows = at.get(f.path) ?? new Map<number, string[]>();
    at.set(f.path, rows);
    const why = namedText(asNamed(FLAG_ROW[f.kind]), tx);
    for (const n of f.lines) rows.set(n, [...(rows.get(n) ?? []), why]);
  }
  return Object.fromEntries([...at].map(([p, rows]) => [p, [...rows].map(([line, why]) => ({ line, why: why.join('；') }))]));
}

/** GP-01, said where the clean room's checks are: a check's verdict is its own exit code, and what it
 *  runs is the code this run wrote, so a pass is the checked code's own report, not proof. */
export const CHECKS_SELF_REPORTED = '检查运行的是这次改动后的代码，结果由它自己报告';

/** Who decides a review's conclusion, as pipeline::grade does: the reviewer picks its verdict, and the
 *  core takes any high finding as a request for changes as well (AW4-7). Said where the composer
 *  explains the review. */
export const REVIEW_VERDICT_RULE = '审查的结论是审查者自己选的，有高级别的问题时内核也当作要求修改';

/** The verify that counts for the decision: the clean room on the run's head, else the latest. */
export function finalVerify(r: Run): Verify | undefined {
  const head = r.wt?.head;
  return [...r.verifies].reverse().find((v) => v.clean_room && v.commit === head) ?? r.verifies[r.verifies.length - 1];
}

/** The clean room of the run's head, as pipeline::grade reads it: an earlier head's says nothing. */
const headCleanRoom = (r: Run): Verify | undefined => (r.wt ? [...r.verifies].reverse().find((v) => v.clean_room && v.commit === r.wt!.head) : undefined);

/** A verify ran after the core first saw the tool configuration outside the tree changed (the run's
 *  env_changed; pipeline.rs tells the stages after it the same, by the same rule): what its checks
 *  reported cannot be relied on (AW4-3). */
export const envChangedFor = (r: Pick<Run, 'env_changed'>, v: Pick<Verify, 'at_ms'>) => !!r.env_changed && v.at_ms >= r.env_changed.first_ms;

/** What the checks of the head say, in a phrase of its own. */
export function checksPhrase(r: Run): { text: string; tone: '' | 'ok' | 'attn' | 'bad' } {
  if (!r.spec.checks.length) return { text: '这次运行没有检查', tone: 'attn' };
  const v = headCleanRoom(r);
  if (!v) return { text: '最终的改动还没有净室复检', tone: 'attn' };
  // What the checks read from outside the tree changed: whatever they reported, it is not to be relied on.
  if (envChangedFor(r, v)) return { text: '检查环境被改动过，净室复检的检查报告不能当真', tone: 'bad' };
  if (v.setup_ok === false) return { text: '净室复检的准备命令失败了', tone: 'bad' };
  // A check passes on its own exit code (GP-01): the words say it reported so, not that it proved so.
  return v.ok ? { text: '净室复检里的检查都报告通过', tone: 'ok' } : { text: '净室复检里有检查没通过', tone: 'bad' };
}

/** One fact of a card's fact line: its words, and the mark that says how it ended (kept in view when
 *  the words are too long for the card: the view cuts the words, never the mark, AU-9 and W6). */
export type Fact = { text: string; mark?: '✓' | '✗' };
export const factText = (f: Fact) => (f.mark ? `${f.text} ${f.mark}` : f.text);

/** Passing checks are named one by one up to this many (`unit ✓ lint ✓`); more are counted (`检查 3/3 ✓`). */
export const CHECKS_NAMED_UP_TO = 2;

/** A verify's checks as facts: each passing one named up to CHECKS_NAMED_UP_TO, counted past it, the
 *  failing ones when any fail; a clean room whose setup failed leads with 「准备 ✗」, whatever its
 *  checks said (W5), and a verify that ran after the check environment changed (`envChanged`,
 *  envChangedFor) leads with 「检查环境 ✗」 (AW4-3). */
export function checkFacts(v: Verify, envChanged = false): Fact[] {
  const lead: Fact[] = [...(envChanged ? [{ text: '检查环境', mark: '✗' as const }] : []), ...(v.setup_ok === false ? [{ text: '准备', mark: '✗' as const }] : [])];
  if (!v.checks.length) return lead.length ? lead : [{ text: '没有检查' }];
  const bad = v.checks.filter((c) => !c.ok || c.moved);
  if (bad.length) return [...lead, ...bad.map((c): Fact => ({ text: c.id, mark: '✗' }))];
  return [...lead, ...(v.checks.length <= CHECKS_NAMED_UP_TO ? v.checks.map((c): Fact => ({ text: c.id, mark: '✓' })) : [{ text: `检查 ${v.checks.length}/${v.checks.length}`, mark: '✓' as const }])];
}

/** checkFacts as one phrase: `unit ✓`, `检查 3/3 ✓`, `准备 ✗ 检查 3/3 ✓`, `检查环境 ✗ 检查 3/3 ✓`. */
export const checksText = (v: Verify, envChanged = false): string => checkFacts(v, envChanged).map(factText).join(' ');

/** The latest review the reviewer submitted (its verdict is the reviewer's own choice), whatever
 *  code it read. */
const latestReview = (r: Run): Attempt | undefined => [...r.attempts].reverse().find((a) => a.kind === 'review' && a.artifact?.body.kind === 'review');

/** The review that read the code Apply would write, as pipeline::grade counts it: the latest review,
 *  only when it started on the run's head. A review of an earlier round says nothing about the
 *  changes after it (UI-08). */
export function headReview(r: Run): Attempt | undefined {
  const last = latestReview(r);
  return last && r.wt && last.commit_before === r.wt.head ? last : undefined;
}

/** What the review record says about the head: `pass` (approved, nothing above low open), `low`
 *  (approved, low findings open), `open` (approved, medium findings open), `changes` (the
 *  reviewer asked for changes, or a high finding stands), `stale` (the latest review asked for
 *  changes and the code changed after it: nobody reviewed the result), `missing` (the run has a
 *  review stage and no review read the head), `none` (no review stage). */
export type ReviewFact = { kind: 'pass' | 'low' | 'open' | 'changes' | 'stale' | 'missing' | 'none'; review?: Attempt };
const asksChanges = (a: Attempt) => a.artifact?.body.kind === 'review' && (a.artifact.body.verdict !== 'approve' || a.artifact.body.findings.some((f) => f.severity === 'high'));
export function reviewFact(r: Run): ReviewFact {
  if (!r.spec.stages.some((s) => s.kind === 'review')) return { kind: 'none' };
  const rev = headReview(r);
  if (rev?.artifact?.body.kind === 'review') {
    const issues = r.issues;
    const f = rev.artifact.body.findings;
    if (asksChanges(rev) || issues.some((i) => i.kind === 'review_blocking')) return { kind: 'changes', review: rev };
    if (f.some((x) => x.severity === 'medium')) return { kind: 'open', review: rev };
    return { kind: f.length ? 'low' : 'pass', review: rev };
  }
  const last = latestReview(r);
  if (last && asksChanges(last)) return { kind: 'stale', review: last };
  return { kind: 'missing' };
}

/** What the review record says, in a phrase of its own (the verdict card's line under the grade). */
export function reviewPhrase(f: ReviewFact): { text: string; tone: '' | 'ok' | 'attn' | 'bad' } {
  switch (f.kind) {
    case 'pass': return { text: '审查没有提出问题', tone: 'ok' };
    case 'low': return { text: '审查只提了低级别的问题', tone: 'ok' };
    case 'open': return { text: '审查提的中级别问题还开着', tone: 'attn' };
    case 'changes': return { text: '审查要求修改', tone: 'bad' };
    case 'stale': return { text: '审查要求修改之后的改动没有再审查', tone: 'bad' };
    case 'missing': return { text: '最终的改动没有经过审查', tone: 'attn' };
    case 'none': return { text: '这次运行没有审查这一步', tone: '' };
  }
}

/** One fact line for a card: `unit ✓ · 审查通过（DeepSeek） · 2 轮 · $1.84`. Says only what the
 *  record supports: a review of an earlier round is not a review of the result (UI-08). */
export function factLine(r: Run, nameOf: (provider: string) => string): string {
  return factParts(r, nameOf).join(' · ');
}

/** factLine's facts one by one, as text, for a card that keeps each fact whole on its line (AU-9). */
export const factParts = (r: Run, nameOf: (provider: string) => string): string[] => factItems(r, nameOf).map(factText);

/** factLine's facts one by one, each with its end mark apart (FactLine in src/views/Facts.tsx cuts
 *  a fact's words before its mark, and counts what does not fit as 「+N」). */
export function factItems(r: Run, nameOf: (provider: string) => string): Fact[] {
  const parts: Fact[] = [];
  if (r.state.kind === 'needs_you' && r.state.why.kind === 'plan_approval') {
    const plan = [...r.attempts].reverse().find((a) => a.kind === 'plan')?.artifact?.body;
    parts.push({ text: plan?.kind === 'plan' ? `方案 ${plan.steps.length} 步` : '方案没交上来' });
  }
  const v = finalVerify(r);
  if (v) parts.push(...checkFacts(v, envChangedFor(r, v)));
  const rf = reviewFact(r);
  const decided = r.state.kind === 'awaiting_decision' || !!r.grade;
  if (rf.review && (rf.kind === 'pass' || rf.kind === 'low' || rf.kind === 'open')) parts.push({ text: `审查通过（${nameOf(rf.review.provider)}）` });
  else if (rf.review && rf.kind === 'changes') parts.push({ text: `审查要求修改（${nameOf(rf.review.provider)}）` });
  else if (rf.kind === 'stale' && decided) parts.push({ text: '改动在审查要求修改后没再审查' });
  else if (rf.kind === 'missing' && decided) parts.push({ text: '最终改动没有审查' });
  if (r.tainted) parts.push({ text: '含网页内容' });
  parts.push({ text: `${r.round} 轮` }, { text: `$${r.spent_usd.toFixed(2)}` });
  return parts;
}

/** Which stage of which round wrote each file of the run: 「实现 r2」. */
export function fileStages(r: Run): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const a of r.attempts) {
    for (const f of a.files) {
      const tag = `${STAGE_NAME[a.kind]} r${a.round}`;
      const list = (out[f.path] ??= []);
      if (!list.includes(tag)) list.push(tag);
    }
  }
  return out;
}

const TESTISH = /(^|\/)(tests?|__tests__|__snapshots__)\/|\.(test|spec)\.|(^|\/)test_[^/]*\.py$|_test\.[^/]+$/i;
/** Why the core puts a path back after a stage (roles.rs scopes; the core records only the path). */
export function revertWhy(path: string, kind: StageKind): string {
  const p = path.replace(/\\/g, '/');
  if (/(^|\/)\.git(ignore|attributes)$/i.test(p)) return 'git 规则文件一律撤回';
  if (kind === 'plan' || kind === 'review') return '这一步不能改文件';
  if (kind === 'implement' && /(^|\/)(vitest|jest)\.config\./i.test(p)) return '实现者不能改测试配置';
  if (kind === 'implement' && TESTISH.test(p)) return '实现者不能改测试';
  if (kind === 'test' && !TESTISH.test(p)) return '测试员只能改测试';
  return '超出这一步的范围';
}

/** pipeline::MAX_ATTEMPTS: stage tasks one run may start. */
export const MAX_ATTEMPTS = 16;

/** pipeline::MAX_OPEN_RUNS: runs that may work at once (spec §4.4). */
export const MAX_OPEN_RUNS = 4;
/** pipeline::RunState::is_open: the run is working and counts against MAX_OPEN_RUNS. */
export const isOpen = (r: Run) => r.state.kind === 'preparing' || r.state.kind === 'stage' || r.state.kind === 'verifying';
/** runs.rs run_event (PL-8): a run that is not working may start working again (Resume, a plan's
 *  approval, 再改一轮, 直接收尾, 重新复检) only while fewer than MAX_OPEN_RUNS other runs work. The
 *  core's sentence when that is not so; null otherwise. */
export function openCap(runs: readonly Run[], r: Run): string | null {
  if (isOpen(r)) return null;
  const others = runs.filter((x) => x.id !== r.id && isOpen(x)).length;
  return others >= MAX_OPEN_RUNS ? `最多同时运行 ${MAX_OPEN_RUNS} 个流水线：请等一个结束再继续这一个` : null;
}

/** The `Why` kinds whose actions runActions copies from pipeline::step: the core's, and blocked, which M6.3 adds
 *  with Rework, Resume, Finish and Discard (anti-laziness-spec §3.3; its Resume goes on through the retry
 *  `after_stage` it comes with, §4.6). Any other kind is a newer core's (W0). */
export const WHY_KINDS: readonly string[] = [
  'plan_approval', 'baseline_unknown', 'interrupted', 'stopped', 'start_failed', 'setup_failed', 'host_failed', 'budget', 'git_config_changed',
  'apply_conflict', 'apply_failed', 'verify_failed', 'scan_failed', 'keep_failed', 'invariant', 'blocked',
];

/** What the user may do now; the same conditions `pipeline::step` checks (it refuses otherwise). */
export function runActions(r: Run) {
  const s = r.state;
  // The core's word for the kind: a newer core can name one this window's types do not have.
  const why: string | null = s.kind === 'needs_you' ? s.why.kind : null;
  const retry = s.kind === 'needs_you' ? s.retry : undefined;
  const deciding = s.kind === 'awaiting_decision';
  const work = !!r.wt && r.wt.head !== r.wt.base;
  // A stopped Prepare has no baseline yet: the core refuses Finish and Rework until it is continued.
  const prepared = retry?.kind !== 'prepare';
  // A kind this copy has no rule for: Resume and Discard, and the core decides whether it goes on (W0).
  if (why !== null && !WHY_KINDS.includes(why)) return { stop: false, resume: true, finish: false, plan: false, rework: false, apply: false, keep: false, discard: true, reverify: false, without: false };
  return {
    stop: s.kind === 'preparing' || s.kind === 'stage' || s.kind === 'verifying',
    // A git config change is accepted by Resume (runs.rs turns it into ConfigAccepted). A plan to
    // decide on is decided on; a plan stage that handed in nothing has a retry: Resume asks again.
    resume: why === 'git_config_changed' || (!!why && !!retry && !['apply_conflict', 'apply_failed', 'invariant', 'keep_failed'].includes(why)),
    finish: !!why && !['plan_approval', 'invariant', 'git_config_changed'].includes(why) && !!r.wt && prepared,
    plan: why === 'plan_approval',
    // blocked: a user round with the user's note, as after a stop (anti-laziness-spec §3.3)
    rework: (deciding || why === 'stopped' || why === 'budget' || why === 'blocked') && r.attempts.length < MAX_ATTEMPTS && prepared,
    // check_apply accepts Apply again after a conflict or a failed apply.
    apply: (deciding || why === 'apply_conflict' || why === 'apply_failed') && !!r.patch && (r.grade === 'green' || r.grade === 'amber' || r.grade === 'red'),
    keep: (deciding || !!why) && work,
    discard: !['applying', 'closing', 'closed'].includes(s.kind),
    // Reverify (PL-14): at the decision, when the clean room of the head did not pass (or never ran on it).
    reverify: deciding && !!r.wt && !headCleanRoom(r)?.ok,
    // ContinueWithout (PL-11): run without the checks whose baseline came out unknown.
    without: why === 'baseline_unknown',
  };
}

/** The decision dock would hold only 放弃 (a setup that failed, a baseline that is not known, a run that
 *  waits for a free slot): the card that says what happened offers it instead, and no dock is drawn. */
export function onlyDiscard(r: Run): boolean {
  const a = runActions(r);
  return r.state.kind === 'needs_you' && !(a.apply || a.keep || a.rework || a.reverify);
}

/** Why a check's baseline says nothing about the base (pipeline.rs Unknown), in words. */
export const UNKNOWN_TEXT: Record<BaselineGap['reason'], string> = {
  timed_out: '超时了', not_run: '没能运行', moved: '改动了受版本控制的文件',
};

/** A stage's cost as the record has it: `约` marks the core's estimate for a stage that ended in the
 *  middle of a turn (Attempt.cost_estimated, PL-4), never a figure the agent reported. */
export const costText = (a: Pick<Attempt, 'cost_usd' | 'cost_estimated'>) => `${a.cost_estimated ? '约 ' : ''}$${a.cost_usd.toFixed(2)}`;
/** The run's spend holds an estimate (at least one stage's cost is the core's estimate). */
export const spentEstimated = (r: Run) => r.attempts.some((a) => a.cost_estimated);

/** pipeline::MIN_STAGE_USD: the least budget a stage starts with. A rework that would leave less
 *  is refused by the core (预算用完了：请先追加预算). */
export const MIN_STAGE_USD = 0.05;
/** What the extra-budget boxes step by (USD), and their rules: where the run stopped for lack of
 *  budget an amount is needed (at least one step); with a rework it is optional, and an empty box or
 *  0 adds nothing. The core checks the total again (pipeline::add_extra). */
export const EXTRA_STEP_USD = 0.5;
export const EXTRA_NEEDED = { min: EXTRA_STEP_USD, max: MAX_RUN_USD, step: EXTRA_STEP_USD } as const;
export const EXTRA_OPTIONAL = { min: 0, max: MAX_RUN_USD, step: EXTRA_STEP_USD } as const;
/** How often a working run's durations are drawn again (ms). */
export const RUN_TICK_MS = 15_000;
/** A request (你的要求) longer than this, in UTF-16 units (a display measure only), folds to two lines with 展开. */
export const ASK_FOLD_CHARS = 90;
/** pipeline::Run::budget_left: the run's budget, plus what the user added, less what was spent. */
export const budgetLeft = (r: Run) => r.spec.budget_usd + r.extra_usd - r.spent_usd;
/** Whether 再改一轮 with this extra amount would have budget for a stage (PL-13, UI-13): `left` is
 *  what remains now, `after` with the extra added. Short: the core would refuse it. */
export function reworkBudget(r: Run, extra: number | null): { left: number; after: number; short: boolean } {
  const left = budgetLeft(r);
  const after = left + (extra && extra > 0 ? extra : 0);
  return { left, after, short: !(after >= MIN_STAGE_USD) };
}

/** What 「再改一轮」 runs, as pipeline.rs routes a round after the first: 实现, the core's checks,
 *  then 测试 only while the tester has not run in this run (it runs once per run), then 审查. */
export function reworkPath(r: Run): string {
  const n = r.round + 1;
  const test = r.spec.stages.some((s) => s.kind === 'test');
  const review = r.spec.stages.some((s) => s.kind === 'review');
  if (test && !r.tester_ran) return review ? `第 ${n} 轮从「实现」开始，然后内核检查、测试和审查。` : `第 ${n} 轮从「实现」开始，然后内核检查和测试。`;
  if (test) return review ? `第 ${n} 轮从「实现」开始，然后内核检查和审查。测试这一步每次运行只做一次，已经做过了。` : `第 ${n} 轮从「实现」开始，然后内核检查。测试这一步每次运行只做一次，已经做过了。`;
  return review ? `第 ${n} 轮从「实现」开始，然后内核检查和审查。` : `第 ${n} 轮从「实现」开始，然后内核检查。`;
}

/** pipeline::unattended_now, inverted: the user's last 「再改一轮」 choice, else the run's start. */
export function attendedNow(r: Run): boolean {
  const last = [...r.loops].reverse().find((l) => l.cause.kind === 'user');
  return last?.cause.kind === 'user' ? last.cause.attended : !r.spec.unattended;
}

/** What 「继续」 does from here (the run's Retry). */
export function retryText(r: Run): string | null {
  if (r.state.kind !== 'needs_you') return null;
  const t = r.state.retry;
  if (!t) return null;
  switch (t.kind) {
    case 'prepare': return '重新准备工作区';
    case 'stage': { const k = r.spec.stages[t.idx]?.kind; return k ? `重新开始「${STAGE_NAME[k]}」这一步` : '重新开始这一步'; }
    case 'verify': return t.clean_room ? '重新做净室复检' : '重新运行内核检查';
    case 'after_stage': return '接着处理上一步交的结果';
    case 'scan': return '重新检查上一步留下的改动';
  }
}

/** 「45 秒」「8 分」「1 小时 5 分」. */
export function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} 秒`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} 分` : `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分` : ''}`;
}

export type Dot = 'done' | 'live' | 'fail' | 'attn' | 'todo';
/** One dot per stage of the run as the sidebar shows it (latest attempt of each kind), then you.
 *  The plan is made once, and so is the tester's work (pipeline.rs `tester_ran`): their latest
 *  attempt of any round counts, so a later round does not show them as still to do (UI-19). */
export function runDots(r: Run): Dot[] {
  const liveN = r.state.kind === 'stage' ? r.state.attempt : null;
  const planWait = r.state.kind === 'needs_you' && r.state.why.kind === 'plan_approval';
  const dots: Dot[] = r.spec.stages.map((s) => {
    const once = s.kind === 'plan' || (s.kind === 'test' && r.tester_ran && !r.attempts.some((a) => a.kind === 'test' && a.round === r.round));
    const own = r.attempts.filter((a) => a.kind === s.kind && (once || a.round === r.round));
    const a = own[own.length - 1];
    if (!a) return 'todo';
    if (a.n === liveN) return 'live';
    if (a.end === 'submitted') return planWait && s.kind === 'plan' ? 'attn' : 'done';
    return a.end ? 'fail' : 'todo';
  });
  const o = r.outcome?.kind;
  dots.push(isWaiting(r) ? 'attn' : o === 'applied' || o === 'kept_branch' ? 'done' : 'todo');
  return dots;
}

/** pipeline::attempt_tainted: it read the web, or worked from something that had. */
export const attemptTainted = (a: Attempt) => a.tainted_in || a.used_web || !!a.artifact?.after_web;
/** pipeline::attempt_private: its words may carry notes kept from third-party services. */
export const attemptPrivate = (a: Attempt) => a.private_in || !!a.artifact?.saw_private;

/**
 * Whether the handoff to `to` carried the own words of input `id`, not only the core's facts about
 * it: pipeline::select_inputs as of when `to` started. The plan's words always; the tester never
 * gets the implementer's; the first review is blind to the implementer's words.
 */
export function inputWords(r: Run, to: Attempt, id: string): boolean {
  if (id[0] !== 'a') return false;
  const src = r.attempts.find((a) => a.n === Number(id.slice(1)));
  if (!src || src.n >= to.n || !src.artifact) return false;
  if (src.kind === 'plan') return true;
  const before = r.attempts.filter((a) => a.n < to.n);
  switch (to.kind) {
    case 'plan': case 'test': return false;
    case 'implement': return true;
    case 'review': {
      if (src.kind === 'test' || src.kind === 'review') return true;
      const blind = !before.some((a) => a.kind === 'review' && a.artifact);
      const impl = [...before].reverse().find((a) => a.kind === 'implement' && a.artifact);
      return !blind && impl?.n === src.n;
    }
  }
}

/** render_inputs withheld this input's words: `to` runs on a third-party service and the source saw private notes. */
export const inputHeld = (r: Run, to: Attempt, id: string): boolean => {
  if (!r.spec.stages[to.stage]?.third_party || !inputWords(r, to, id)) return false;
  const src = r.attempts.find((a) => a.n === Number(id.slice(1)));
  return !!src && attemptPrivate(src);
};
export const attemptHeld = (r: Run, a: Attempt | undefined): boolean => !!a && a.inputs.some((id) => inputHeld(r, a, id));

/** Input ids an attempt was handed, in words: a3 → 实现 r2, v2 → 内核检查 v2, p → 你批准的方案. */
export function inputName(r: Run, id: string): string {
  if (id === 'p') return '你批准的方案';
  const n = Number(id.slice(1));
  if (id[0] === 'v') return r.verifies.find((v) => v.n === n)?.clean_room ? `净室复检 v${n}` : `内核检查 v${n}`;
  const a = r.attempts.find((x) => x.n === n);
  return a ? `${STAGE_NAME[a.kind]} r${a.round}` : id;
}

// ----- the plan the user approves -----------------------------------------------------------------
// pipeline.rs decides whose words each approved step is (user_plan_block): a title equal to one of
// the planner's is the planner's words, quoted (and withheld from a third-party stage when the
// planner saw private notes); only a changed or added title is the user's own. The view marks
// the steps by the same rule, so it never shows the planner's words as the user's (CONF-12, PL-2).

/** pipeline.rs clean_steps: 1 to 15 steps of 1 to 120 characters, one line each. */
export const MAX_STEPS = 15;
export const MAX_STEP_CHARS = 120;
/** A step title shows its length once it is this many characters short of MAX_STEP_CHARS. */
export const STEP_COUNT_LEAD = 20;
export const STEP_COUNT_FROM = MAX_STEP_CHARS - STEP_COUNT_LEAD;

/** Characters as the core counts them (Rust `chars()`: code points), never UTF-16 units: an emoji
 *  is one character, not two (UI-05). */
export const cpLen = (s: string) => [...s].length;
/** The first `n` characters, cut between code points (never inside a surrogate pair). */
export const cpClip = (s: string, n: number) => (cpLen(s) <= n ? s : [...s].slice(0, n).join(''));
/** Rust's `str::trim`: the White_Space characters. JavaScript's trim also drops U+FEFF, which the
 *  core keeps, so a title compared after `trim()` could differ from the core's view of it. */
export const coreTrim = (s: string) => s.replace(/^[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/g, '');
/** A step title as typed: one line (line breaks and other control characters become a space, the
 *  core refuses them). */
export const stepInput = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ');
/** The title without the characters that hide or turn text around (src/hidden.ts). */
export const stripHidden = (s: string) => strip(s);

/** The step titles a plan attempt submitted, as the core compares them (pipeline.rs plan_titles). */
export function planTitles(a: Attempt | undefined): string[] {
  const b = a?.artifact?.body;
  return b?.kind === 'plan' ? b.steps.map((s) => coreTrim(s.title)) : [];
}

export type StepOwner = 'planner' | 'user';
/** Whose words a title is: the planner's when it equals one of the planner's titles (by text, so
 *  moving or deleting a step changes nothing for the others), else the user's own. */
export const stepOwner = (title: string, proposed: readonly string[]): StepOwner => (proposed.includes(coreTrim(title)) ? 'planner' : 'user');

export type StepRow = { owner: StepOwner; chars: number; empty: boolean; long: boolean; hidden: boolean };
export type PlanDraft = {
  /** What 批准 sends: null when the titles are the planner's, in its order (pipeline.rs then
   *  records no edit and nothing becomes the user's words); else every title, in order. */
  steps: string[] | null;
  edited: boolean;
  rows: StepRow[];
  /** How many titles go on as the user's own words. */
  mine: number;
  /** Why the steps cannot be sent as they are (null: they can). */
  block: string | null;
};
/** The plan approval form, read as the core will read it. `proposed`: the planner's titles
 *  (planTitles), empty when the plan stage handed in nothing. */
export function planDraft(proposed: readonly string[], titles: readonly string[]): PlanDraft {
  const trimmed = titles.map(coreTrim);
  const edited = !(trimmed.length === proposed.length && trimmed.every((t, i) => t === proposed[i]));
  const rows = trimmed.map((t) => ({ owner: stepOwner(t, proposed), chars: cpLen(t), empty: !t, long: cpLen(t) > MAX_STEP_CHARS, hidden: reveal(t)[1] }));
  const at = (f: (x: StepRow) => boolean) => rows.findIndex(f) + 1;
  const block = !rows.length ? '至少要有一步'
    : rows.length > MAX_STEPS ? `最多 ${MAX_STEPS} 步`
      : at((x) => x.empty) ? `第 ${at((x) => x.empty)} 步还没有写`
        : at((x) => x.long) ? `第 ${at((x) => x.long)} 步超过 ${MAX_STEP_CHARS} 个字`
          // The user's own words never carry characters the user cannot see (UI-06): a title that
          // goes on as the planner's is quoted as the planner's, marks and all.
          : edited && at((x) => x.owner === 'user' && x.hidden) ? `第 ${at((x) => x.owner === 'user' && x.hidden)} 步含有看不见或改变方向的字符：去掉之后才能按你的话交过去`
            : null;
  return { steps: edited ? trimmed : null, edited, rows, mine: edited ? rows.filter((x) => x.owner === 'user').length : 0, block };
}

export type ApprovedStep = { title: string; owner: StepOwner };
/** The plan as the user approved it, each step marked as the core marks it; [] when the user went on
 *  without a plan, null before any approval. */
export function approvedSteps(r: Run): ApprovedStep[] | null {
  const e = r.plan_endorsed;
  if (!e) return null;
  const proposed = planTitles(r.attempts.find((a) => a.n === e.attempt));
  if (!e.edited_steps) return proposed.map((title) => ({ title, owner: 'planner' }));
  return e.edited_steps.map((title) => ({ title, owner: stepOwner(title, proposed) }));
}

/** What the user asked for after the start: the note of each 「再改一轮」, in order (UI-21). */
export type UserNote = { round: number; note: string; attended: boolean; extra_usd: number; at_ms: number };
export const userNotes = (r: Run): UserNote[] =>
  r.loops.flatMap((l) => (l.cause.kind === 'user' ? [{ round: l.to_round, note: l.cause.note, attended: l.cause.attended, extra_usd: l.cause.extra_usd, at_ms: l.at_ms }] : []));

// ----- the stage map: one row per round, one column per stage and core checkpoint -----------------

export type MapCol = { key: string; kind: 'stage' | 'check' | 'clean' | 'you'; stage?: StageKind; label: string };
export type YouState = 'waiting' | 'needs' | 'done' | 'rework' | 'busy' | 'idle';
export type MapCell =
  | { t: 'stage'; key: string; col: MapCol; round: number; attempts: Attempt[]; ghost: boolean }
  | { t: 'check'; key: string; col: MapCol; round: number; verifies: Verify[]; live: boolean; ghost: boolean }
  | { t: 'you'; key: string; col: MapCol; round: number; state: YouState; label: string };
/** A connector between two cells of a row; `inputs`: the attempt whose handoff it carries. */
export type MapEdge = { from: string; to: string; tainted: boolean; inputs: number | null; withheld: boolean; pending: boolean; live: boolean };
/** A rework: from what failed (or from you) down to the next round's 实现, labelled from the core cause.
 *  `generic`: a cause the window has no words for (a newer core's kind), labelled with its id (causeText). `cause`: the
 *  core's kind, whatever it is. */
export type MapRework = { from: string; to: string; label: Named; cause: string; generic?: true; tainted: boolean; inputs: number | null; withheld: boolean };
/** Step 6's causes (anti-laziness-spec §5.3): drawn in amber, as a review's are. */
export const EVIDENCE_CAUSES: readonly string[] = ['evidence', 'tests_dont_fail'];
export type MapModel = { cols: MapCol[]; rows: { round: number; cells: MapCell[] }[]; edges: MapEdge[]; reworks: MapRework[] };

export const cellKey = (round: number, col: string) => `${round}:${col}`;

/** The rework label from the core cause: 「unit 退步」, 「审查要求修改 · 1 高」, 「你要求再改一轮」; step 6's two by the
 *  catalog (anti-laziness-spec §5.3): unfinished work handed in, and new tests that pass on the old code. A cause the
 *  window has no words for is its id, generic: never a checks failure (F14, W0). */
export function causeText(r: Run, c: AnyCause): Named {
  switch (c.kind) {
    case 'evidence': return { tx: { k: 'ev.run.cause.evidence', p: { gaps: c.gaps, open: c.open } } };
    case 'tests_dont_fail': return { tx: { k: 'ev.run.cause.tests' } };
    case 'user': return { text: '你要求再改一轮' };
    case 'review': return { text: `审查要求修改${c.high ? ` · ${c.high} 高` : ''}${c.medium ? ` · ${c.medium} 中` : ''}` };
    case 'checks': {
      const v = r.verifies.find((x) => x.n === c.verify);
      if (!v) return { text: '检查没通过' };
      if (v.regressed.length) return { text: `${v.regressed.join('、')} 退步` };
      if (v.failed.length) return { text: `${v.failed.join('、')} 没通过` };
      return { text: v.setup_ok === false ? '准备命令失败' : '检查没通过' };
    }
    default: return generic((c as { kind: string }).kind);
  }
}

function youCell(r: Run): { state: YouState; label: string } {
  switch (r.state.kind) {
    case 'awaiting_decision': return { state: 'waiting', label: '等你决定' };
    case 'needs_you': return { state: 'needs', label: r.state.why.kind === 'plan_approval' ? (r.state.retry ? '方案没交上来' : '批准方案') : '等你处理' };
    case 'applying': return { state: 'busy', label: '正在应用' };
    case 'closing': return { state: 'busy', label: '正在收尾' };
    case 'closed': return { state: 'done', label: runPhase(r).label };
    default: return { state: 'idle', label: '还没到' };
  }
}

export function mapModel(r: Run): MapModel {
  const cols: MapCol[] = [];
  for (const s of r.spec.stages) {
    cols.push({ key: s.kind, kind: 'stage', stage: s.kind, label: STAGE_NAME[s.kind] });
    if (s.kind === 'implement' || s.kind === 'test') cols.push({ key: `check-${s.kind}`, kind: 'check', stage: s.kind, label: '内核检查' });
  }
  cols.push({ key: 'clean', kind: 'clean', label: '净室复检' }, { key: 'you', kind: 'you', label: '你决定' });
  const col = (k: string) => cols.find((c) => c.key === k) ?? cols[0];
  const has = (k: string) => cols.some((c) => c.key === k);
  const byN = new Map(r.attempts.map((a) => [a.n, a]));
  const last = Math.max(1, r.round, ...r.attempts.map((a) => a.round), ...r.loops.map((l) => l.to_round));
  const cells = new Map<string, MapCell>();
  const checkCell = (round: number, k: string) => {
    const key = cellKey(round, k);
    let c = cells.get(key);
    if (!c || c.t !== 'check') {
      c = { t: 'check', key, col: col(k), round, verifies: [], live: false, ghost: false };
      cells.set(key, c);
    }
    return c;
  };

  for (const a of r.attempts) {
    const key = cellKey(a.round, a.kind);
    const c = cells.get(key);
    if (c?.t === 'stage') c.attempts.push(a);
    else cells.set(key, { t: 'stage', key, col: col(a.kind), round: a.round, attempts: [a], ghost: false });
  }
  // A verify sits after the stage it checked, in that stage's round; the clean room in its own column.
  const writer = (round: number) => [...r.attempts].reverse().find((a) => a.round === round && (a.kind === 'implement' || a.kind === 'test'));
  for (const v of r.verifies) {
    const after = v.after_attempt != null ? byN.get(v.after_attempt) : undefined;
    const round = after?.round ?? r.round;
    if (v.clean_room) { checkCell(round, 'clean').verifies.push(v); continue; }
    const w = after && (after.kind === 'implement' || after.kind === 'test') ? after : writer(round);
    const k = w && has(`check-${w.kind}`) ? `check-${w.kind}` : 'check-implement';
    checkCell(round, has(k) ? k : 'clean').verifies.push(v);
  }
  if (r.state.kind === 'verifying') {
    const w = writer(r.round);
    const k = r.state.clean_room ? 'clean' : w && has(`check-${w.kind}`) ? `check-${w.kind}` : 'check-implement';
    checkCell(r.round, has(k) ? k : 'clean').live = true;
  }
  // The next round's 实现 exists as soon as the loop does (its attempt may not have started yet).
  for (const l of r.loops) {
    const key = cellKey(l.to_round, 'implement');
    if (!cells.has(key) && has('implement')) cells.set(key, { t: 'stage', key, col: col('implement'), round: l.to_round, attempts: [], ghost: true });
    if (l.cause.kind === 'user') cells.set(cellKey(l.from_round, 'you'), { t: 'you', key: cellKey(l.from_round, 'you'), col: col('you'), round: l.from_round, state: 'rework', label: '再改一轮' });
  }
  const yc = youCell(r);
  cells.set(cellKey(last, 'you'), { t: 'you', key: cellKey(last, 'you'), col: col('you'), round: last, ...yc });
  // While the run works, or waits for its plan to be approved, what is still ahead in this round is drawn as ghosts.
  const planWait = r.state.kind === 'needs_you' && r.state.why.kind === 'plan_approval';
  // The tester runs once per run (pipeline.rs after_writes, `tester_ran`): a later round goes from
  // the implementer's checks straight to the review, so no 测试 is promised there (UI-19).
  const noTest = r.tester_ran && !r.attempts.some((a) => a.kind === 'test' && a.round === last);
  if ((isWorking(r) && r.state.kind !== 'applying' && r.state.kind !== 'closing') || planWait) {
    const idx = (k: string) => cols.findIndex((c) => c.key === k);
    const reached = Math.max(-1, ...cols.filter((c) => c.kind !== 'you' && cells.has(cellKey(last, c.key))).map((c) => idx(c.key)));
    for (const c of cols) {
      if (c.kind === 'you' || idx(c.key) <= reached) continue;
      if (noTest && (c.key === 'test' || c.key === 'check-test')) continue;
      const key = cellKey(last, c.key);
      if (cells.has(key)) continue;
      // A plan is made in the first round only.
      if (c.kind === 'stage') { if (c.stage !== 'plan' || last === 1) cells.set(key, { t: 'stage', key, col: c, round: last, attempts: [], ghost: true }); }
      else cells.set(key, { t: 'check', key, col: c, round: last, verifies: [], live: false, ghost: true });
    }
  }

  const rows: MapModel['rows'] = [];
  for (let round = 1; round <= last; round++) rows.push({ round, cells: cols.map((c) => cells.get(cellKey(round, c.key))).filter((c): c is MapCell => !!c) });

  // Taint: the text a connector carries comes from a stage that read the web, or from checks run
  // on code such a stage could have written (pipeline::input_taint).
  const firstTaint = Math.min(...r.attempts.filter(attemptTainted).map((a) => a.n));
  const latest = (c: MapCell | undefined) => (c?.t === 'stage' ? c.attempts[c.attempts.length - 1] : undefined);
  const carriesTaint = (c: MapCell) => {
    if (c.t === 'stage') { const a = latest(c); return !!a && attemptTainted(a); }
    if (c.t === 'check') return c.verifies.some((v) => (v.after_attempt ?? 0) >= firstTaint);
    return r.attempts.some((a) => a.round <= c.round && attemptTainted(a));
  };
  // Words of tasks that saw private notes are withheld from a third-party receiver (render_inputs).
  const withheld = (a: Attempt | undefined) => attemptHeld(r, a);
  const liveN = r.state.kind === 'stage' ? r.state.attempt : null;
  const ghostly = (c: MapCell) => (c.t === 'you' ? c.state === 'idle' : c.ghost);

  const edges: MapEdge[] = [];
  for (const row of rows) {
    for (let i = 1; i < row.cells.length; i++) {
      const a = row.cells[i - 1];
      const b = row.cells[i];
      const dst = latest(b);
      edges.push({
        from: a.key, to: b.key,
        tainted: carriesTaint(a) || (!!dst && dst.tainted_in),
        inputs: dst && dst.inputs.length ? dst.n : null,
        withheld: withheld(dst),
        pending: ghostly(b),
        live: (!!dst && dst.n === liveN) || (b.t === 'check' && b.live),
      });
    }
  }
  const reworks: MapRework[] = [];
  // Where a round stopped: its last node before 你决定.
  const lastOf = (round: number) => cols.filter((c) => c.kind !== 'you').map((c) => cellKey(round, c.key)).filter((k) => cells.has(k)).pop() ?? null;
  for (const l of r.loops) {
    const cause: AnyCause = l.cause;
    let from: string | null = null;
    if (cause.kind === 'user') from = cellKey(l.from_round, 'you');
    else if (cause.kind === 'review') { const a = byN.get(cause.attempt); from = a ? cellKey(a.round, 'review') : null; }
    else if (cause.kind === 'checks') from = [...cells.values()].find((c) => c.t === 'check' && c.verifies.some((v) => v.n === cause.verify))?.key ?? null;
    else {
      // Step 6's causes, and one the window has no words for (W0), start at the attempt they name, as a review's
      // does, else where the round stopped.
      const named = (cause as { attempt?: number }).attempt;
      const a = r.attempts.find((x) => x.n === named);
      from = a ? cellKey(a.round, a.kind) : lastOf(l.from_round);
    }
    const to = cellKey(l.to_round, 'implement');
    if (!from || !cells.has(from) || !cells.has(to)) continue;
    const dst = cells.get(to);
    const first = dst?.t === 'stage' ? dst.attempts[0] : undefined;
    const said = causeText(r, cause);
    reworks.push({
      from, to, label: said, cause: cause.kind, ...(said.generic && { generic: said.generic }),
      tainted: !!first?.tainted_in || r.attempts.some((a) => a.round <= l.from_round && attemptTainted(a)),
      inputs: first && first.inputs.length ? first.n : null,
      withheld: withheld(first),
    });
  }
  return { cols, rows, edges, reworks };
}

// ----- best-of-2 (二选一) -------------------------------------------------------------------------

/** The two lanes of a group are 「A」 (lane 0) and 「B」 (lane 1). */
export const laneName = (lane: number) => (lane === 1 ? 'B' : 'A');

/** How long the compare page waits after the lanes' records change before it asks compare_runs
 *  again (ms): while the lanes work, their records change many times a second. */
export const COMPARE_RELOAD_MS = 350;

/** A list entry: a single run, or a best-of-2 group shown once with its lanes (A first). */
export type RunItem = { t: 'run'; run: Run } | { t: 'group'; id: string; lanes: Run[] };

/** Runs in their order, each group once, where its first lane appears. */
export function runItems(runs: Run[]): RunItem[] {
  const out: RunItem[] = [];
  const at = new Map<string, Extract<RunItem, { t: 'group' }>>();
  for (const r of runs) {
    if (!r.group) { out.push({ t: 'run', run: r }); continue; }
    const g = at.get(r.group);
    if (g) g.lanes.push(r);
    else { const n = { t: 'group' as const, id: r.group, lanes: [r] }; at.set(r.group, n); out.push(n); }
  }
  for (const g of at.values()) g.lanes.sort((a, b) => a.lane - b.lane);
  return out;
}

/** The lanes of one group, A first. */
export const groupLanes = (runs: Run[], group: string) => runs.filter((r) => r.group === group).sort((a, b) => a.lane - b.lane);

/** runs.rs sibling_taken: another lane of the group is being applied, or was applied or kept.
 *  The core refuses Apply and Keep then; the UI only explains it. */
export function siblingTaken(lanes: Run[], r: Run): string | null {
  for (const o of lanes) {
    // runs.rs is_sibling: the same group from the same start (an old group may share the id, RUNS-07).
    if (o.id === r.id || !r.group || o.group !== r.group || o.created_ms !== r.created_ms) continue;
    if (o.state.kind === 'applying') return '另一条线路正在应用到项目，这一条不能同时采用';
    if (o.outcome?.kind === 'applied') return '这一组的另一条线路已经应用到项目，这一条不能再采用';
    if (o.outcome?.kind === 'kept_branch') return '这一组的另一条线路已经保留为分支，这一条不能再采用';
  }
  return null;
}

/** The lane the user took (being applied, applied or kept as a branch), if any. */
export const chosenLane = (lanes: Run[]) =>
  lanes.find((r) => r.state.kind === 'applying' || r.outcome?.kind === 'applied' || r.outcome?.kind === 'kept_branch') ?? null;

/** What a group is doing, in a few words: the lane taken once there is one, else what the open
 *  lanes do or wait for. Never which lane is better. */
export function groupPhase(lanes: Run[]): { label: string; tone: RunTone } {
  const c = chosenLane(lanes);
  if (c) {
    const L = laneName(c.lane);
    if (c.state.kind === 'applying') return { label: `正在应用 ${L}`, tone: 'running' };
    if (c.outcome?.kind === 'applied') return { label: c.outcome.forced ? `已强制采用 ${L}` : `已采用 ${L}`, tone: 'ok' };
    return { label: `${L} 已保留为分支`, tone: 'ok' };
  }
  const open = lanes.filter((r) => r.state.kind !== 'closed');
  if (!open.length) return { label: '已放弃', tone: 'idle' };
  const waiting = open.filter(isWaiting);
  if (open.some(isWorking)) {
    return { label: waiting.length ? `${waiting.map((r) => laneName(r.lane)).join('、')} 等你 · 另一条进行中` : open.length > 1 ? '两条线路进行中' : runPhase(open[0]).label, tone: 'running' };
  }
  if (open.length > 1 && open.every((r) => r.state.kind === 'awaiting_decision')) return { label: '等你二选一', tone: 'attn' };
  return { label: open.length > 1 ? '等你处理' : runPhase(open[0]).label, tone: waiting.length ? 'attn' : 'idle' };
}

export type FactTone = '' | 'ok' | 'attn' | 'bad';
/** One row of the compare table: what each lane's record says, and whether the two differ.
 *  Tones are the facts' own (a failed check is bad in either lane); nothing ranks the lanes. */
export type FactRow = {
  key: string; label: string; a: string; b: string; ta: FactTone; tb: FactTone; differs: boolean;
  /** A count or an amount (files, rounds, cost, time…): the view sets its digits in tabular figures. */
  num: boolean;
};

const STATE_WORD: Record<RunFacts['state'], string> = {
  preparing: '准备中', stage: '进行中', verifying: '复检中', needs_you: '等你处理', awaiting_decision: '等你决定',
  applying: '正在应用', closing: '收尾中', closed: '已结束',
};

/** The facts table of 对比, from compare_runs alone. `svc` names a stage's service. */
export function compareRows(c: Compare, svc: (u: StageUse) => string): FactRow[] {
  const cell = (f: RunFacts, key: string): [string, FactTone] => {
    switch (key) {
      case 'impl': return [f.implement ? svc(f.implement) : '—', ''];
      case 'review':
        return f.review
          ? [`${svc(f.review)}${f.review.other_vendor === true ? '（另一家）' : f.review.other_vendor === false ? '（和实现者同一家）' : ''}`, f.review.other_vendor === false ? 'attn' : '']
          : ['没有审查这一步', ''];
      case 'grade':
        if (!f.grade) return [STATE_WORD[f.state] ?? f.state, ''];
        { const w = gradeWords(f); return [w.chip, w.tone === 'green' ? 'ok' : w.tone === 'red' ? 'bad' : w.tone === 'amber' ? 'attn' : '']; }
      case 'clean': {
        const cr = f.clean_room;
        if (!cr) return ['还没有', ''];
        if (cr.setup_ok === false) return ['准备命令失败', 'bad'];
        if (!cr.total) return ['没有检查', 'attn'];
        // A pass is the check's own report of the code this lane wrote (GP-01), and a report from
        // after the check environment changed is not to be relied on (AW4-3).
        const reported = `${cr.passed}/${cr.total} 报告通过${cr.failed.length ? ` · ✗ ${cr.failed.join(' ')}` : ''}`;
        if (f.issues.some((i) => i.kind === 'check_env_changed')) return [`${reported} · 检查环境被改动过`, 'bad'];
        return [reported, cr.ok ? 'ok' : 'bad'];
      }
      case 'files': return [`${f.files} 个文件 +${f.additions} −${f.deletions}`, ''];
      case 'verdict': {
        // compare_runs reports a review only when it read this head (runs.rs run_facts, as the
        // grade does); the grade's issues say why there is none, and they win (UI-08).
        const issues = f.issues;
        if (issues.some((i) => i.kind === 'review_stale')) return ['要求修改后没再审查', 'bad'];
        if (issues.some((i) => i.kind === 'review_missing')) return ['没有覆盖最终改动', 'attn'];
        if (!f.verdict) return ['没有', ''];
        const pass = f.verdict === 'approve' && !f.issues.some((i) => i.kind === 'review_blocking');
        return [pass ? '通过' : '要求修改', pass ? 'ok' : 'bad'];
      }
      // No review of this head: it has no findings to count, not zero of them.
      case 'findings': return f.verdict ? [`高 ${f.findings.high} · 中 ${f.findings.medium} · 低 ${f.findings.low}`, f.findings.high ? 'bad' : f.findings.medium ? 'attn' : ''] : ['—', ''];
      case 'rounds': return [`${f.rounds} 轮 · ${f.attempts} 步`, ''];
      case 'cost': return [`$${f.spent_usd.toFixed(2)}`, ''];
      case 'time': return [span(f.elapsed_ms), ''];
      case 'reverted': return [String(f.reverted), f.reverted ? 'bad' : ''];
      // The core counts the two apart (CONF-10): never one inside the other.
      case 'denied': return [refusalText({ denied: f.denied, auto: f.auto_denied }), ''];
      case 'flags': return [String(f.flags), f.flags ? 'attn' : ''];
      case 'web': return [f.tainted ? '有' : '没有', f.tainted ? 'attn' : ''];
      case 'base': return [short(f.base) || '—', ''];
      default: return ['', ''];
    }
  };
  const rows: [string, string][] = [
    ['impl', '实现'], ['review', '审查'], ['grade', '内核结论'], ['clean', '净室复检'], ['files', '改动'], ['verdict', '审查结论'],
    ['findings', '审查意见'], ['rounds', '轮数'], ['cost', '花费'], ['time', '用时'], ['reverted', '撤回的越权改动'],
    ['denied', '被拒的操作'], ['flags', '要你确认的文件'], ['web', '含网页内容'], ['base', '基于'],
  ];
  return rows.map(([key, label]) => {
    const [a, ta] = cell(c.a, key);
    const [b, tb] = cell(c.b, key);
    return { key, label, a, b, ta, tb, differs: a !== b, num: NUMERIC.has(key) };
  });
}

/** The compare page's sentence about review, from the lanes' own specs (UI-08): it says the review
 *  went to another vendor only when every lane's did. For src/views/Compare.tsx (the handover names
 *  the line it replaces). */
export function compareReviewText(lanes: readonly Run[]): string {
  const reviews = lanes.map((r) => r.spec.stages.find((s) => s.kind === 'review'));
  if (reviews.every((s) => !s)) return '这次没有审查这一步。';
  if (reviews.some((s) => !s)) return '只有一条线路有审查这一步。';
  if (reviews.every((s) => s!.other_vendor === true)) return '每条线路的审查都交给和它的实现者不同的另一家。';
  return '有线路的审查和它的实现者用的是同一家服务。';
}

/** The rows of the compare table that hold counts and amounts. */
const NUMERIC = new Set(['files', 'findings', 'rounds', 'cost', 'time', 'reverted', 'denied', 'flags']);

/** The compare table as it is read: the facts that differ first, in their usual order, then the
 *  ones that are the same (the view folds those behind one line). An order of attention only:
 *  nothing here says which lane is better. */
export function splitFacts(rows: FactRow[]): { differ: FactRow[]; same: FactRow[] } {
  return { differ: rows.filter((r) => r.differs), same: rows.filter((r) => !r.differs) };
}

/** The facts that say who does a lane's work: its implementer and its reviewer. Two lanes of a
 *  best-of-2 differ there by design, so the table names them under the lanes' headings and does not
 *  count them among the differences (AU-6). */
export const WHO_KEYS: readonly string[] = ['impl', 'review'];
export function laneHeads(differ: readonly FactRow[]): { who: FactRow[]; rest: FactRow[] } {
  return { who: differ.filter((r) => WHO_KEYS.includes(r.key)), rest: differ.filter((r) => !WHO_KEYS.includes(r.key)) };
}

/** The line the same facts fold behind: 「其余 7 项相同」, or 「15 项都相同」 when nothing differs. */
export function sameLabel(differ: number, same: number): string {
  return differ ? `其余 ${same} 项相同` : `${same} 项都相同`;
}

/** A count or amount cut into its numbers and the words around them, so the view can set the
 *  digits in tabular figures: `5 个文件 +59 −1` → 5 · 个文件 · +59 · −1. `sign` marks added (+)
 *  and removed (−) lines. */
export type AmountPart = { text: string; kind: 'num' | 'word'; sign?: '+' | '−' };
export function amountParts(text: string): AmountPart[] {
  const out: AmountPart[] = [];
  text.split(/([+−]?\$?\d+(?:\.\d+)?)/).forEach((part, i) => {
    if (!part) return;
    if (i % 2 === 0) out.push({ text: part, kind: 'word' });
    else if (part[0] === '+' || part[0] === '−') out.push({ text: part, kind: 'num', sign: part[0] });
    else out.push({ text: part, kind: 'num' });
  });
  return out;
}
