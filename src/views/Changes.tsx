// The changes view: a file list and a line diff. Used by a task's 改动 tab; a pipeline run's
// decision shows its stored patch the same way, with which stage wrote each file. Every file is
// held against the core's own list and counts (src/diff.ts): a file whose text is not here is
// never shown as another file. It says so, and in the decision view it loads on request; a file
// whose drawn rows do not add up is marked and does not count as seen. Diff text is repository
// and agent content: plain text only, invisible and direction characters shown.
import { ChevronsDown, FileDiff, FileWarning, GitBranch, RotateCw, TriangleAlert } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { reveal, type Changes } from '../api';
import { drawnHead, foldedRows, patchModel, ROW_FOLD_HEAD, rowChars, ROWS_STEP, VIEW_KB, type DiffFile, type FileView, type PatchModel } from '../diff';
import { revealLine } from '../hidden';
import { own } from '../own';
import { rowTip, type RowMark } from '../runinfo';
import { Empty } from '../ui';

const STATUS_NAME: Record<string, string> = { M: '修改', A: '新增', D: '删除', R: '重命名', '?': '新增', U: '冲突', T: '类型改变' };
const NO_ROWS: ReadonlySet<number> = new Set();
/** The pseudo-entry for lines that belong to no file (before the first `diff --git`). */
const STRAY = '\u0000stray';

/** Loading state of a file the decision view fetches: true while it loads, else the error. */
export type Loads = Readonly<Record<string, true | string>>;

export const ChangesView = memo(function ChangesView({ changes, model, loading, onRefresh, head, chips, flagged, focus, loads, onLoad, onDrawn }: {
  changes: Changes | null; loading: boolean; onRefresh: () => void;
  /** The decision view's own model of its patch (it loads the files its first text does not hold). */
  model?: PatchModel | null;
  /** Replaces the branch label at the top of the file list. */
  head?: ReactNode;
  /** Per-file tags, e.g. the stages that wrote it (「实现 r2」). */
  chips?: Record<string, string[]>;
  /** Added lines (new-file numbers) the core flagged, per path, with what each flag says: shown in amber. */
  flagged?: Record<string, readonly RowMark[]>;
  /** A path to show (changes when the caller asks for another one), and a line of it to draw and
   *  scroll to (a flagged line, new-file numbering). */
  focus?: { path: string; n: number; line?: number };
  loads?: Loads;
  /** Loads a file the first text does not hold (the decision view). */
  onLoad?: (path: string) => void;
  /** A file's last row has been drawn (the decision view holds Apply until every long file's has). */
  onDrawn?: (path: string) => void;
}) {
  const m = useMemo(
    () => model ?? (changes ? patchModel({ list: changes.files, text: changes.diff, truncated: changes.truncated }) : null),
    [model, changes],
  );
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => { if (focus) setSel(focus.path); }, [focus?.path, focus?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  // First shown: what the caller pointed at, else the first flagged file, else the list's first.
  const list = changes?.files ?? [];
  const first = list.find((f) => flagged?.[f.path]) ?? list[0];
  const cur = sel ?? first?.path ?? null;
  const view: FileView | undefined = cur != null && m ? m.files[cur] : undefined;
  const extra = cur != null && m ? m.extra.find((f) => f.path === cur) : undefined;
  // A file that is not here yet loads when it is chosen.
  const want = view?.state === 'unloaded' && onLoad && cur != null && !loads?.[cur] ? cur : null;
  useEffect(() => { if (want) onLoad?.(want); }, [want]); // eslint-disable-line react-hooks/exhaustive-deps
  const marks = useMemo(() => new Map((cur != null ? flagged?.[cur] ?? [] : []).map((x) => [x.line, x.why])), [cur, flagged]);

  if (!changes || !m) return <div className="pane-center"><span className="spin" /></div>;
  // reason: the core did not run git (not installed, or repository config it cannot neutralize).
  if (!changes.git && changes.reason) return <Empty icon={<TriangleAlert size={20} />} title="没有显示改动" hint={changes.reason} />;
  if (!changes.git) return <Empty icon={<GitBranch size={20} />} title="这个目录不是 git 仓库" hint="改动视图基于 git diff。先在目录里运行 git init 并提交一次，就能逐行查看 agent 的修改。" />;
  if (!changes.files.length && !m.extra.length && !m.stray.length) return <Empty icon={<FileDiff size={20} />} title="还没有改动" hint="相对 HEAD，工作区是干净的" />;
  const add = changes.files.reduce((n, f) => n + f.additions, 0);
  const del = changes.files.reduce((n, f) => n + f.deletions, 0);
  const more = changes.more_untracked;
  const odd = m.extra.length + (m.stray.length ? 1 : 0);
  const cutNote = !model && m.unseen.length > 0;
  return (
    <div className="changes">
      <div className="ch-list">
        <div className="ch-head">
          {head ?? <span><GitBranch size={12} />{changes.branch ?? 'HEAD'}</span>}
          <span className="grow" />
          <span className="n-add">+{add}</span><span className="n-del">−{del}</span>
          <button type="button" className="icon-btn" aria-label="刷新" onClick={onRefresh}><RotateCw size={13} className={loading ? 'spinning' : ''} /></button>
        </div>
        {(m.mismatched.length > 0 || odd > 0) && (
          <div className="ch-warn block" role="alert"><TriangleAlert size={13} /><span>有文件显示出来的行和内核记录的对不上，下面标着「对不上」：它们不算看过。</span></div>
        )}
        {cutNote && <div className="ch-warn"><FileWarning size={13} /><span>{`改动超过 ${VIEW_KB} KB：标着「没显示完」的文件，这里只能看到前面的部分或看不到。`}</span></div>}
        {changes.files.map((f) => {
          const tags = chips?.[f.path] ?? [];
          const st = m.files[f.path]?.state;
          const ld = loads?.[f.path];
          return (
            <button type="button" key={f.path} className={`ch-file ${cur === f.path ? 'on' : ''} ${flagged?.[f.path] ? 'flagged' : ''} ${st === 'mismatch' ? 'bad' : ''} ${tags.length || (st && st !== 'shown') ? 'two' : ''}`} onClick={() => setSel(f.path)}>
              <span className={`fstat s-${f.status[0]}`} title={own(STATUS_NAME, f.status[0]) ?? f.status}>{f.status[0] === '?' ? 'A' : f.status[0]}</span>
              <span className={`fname ${tags.length || (st && st !== 'shown') ? 'two' : ''}`} title={f.path}>
                <b>{reveal(f.path.split('/').pop() ?? '')[0]}</b><span className="dim">{reveal(f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '')[0]}</span>
                {(tags.length > 0 || (st && st !== 'shown')) && (
                  <span className="fchips">
                    {st === 'mismatch' && <i className="fc-bad">对不上</i>}
                    {st === 'unloaded' && <i className="fc-wait">{ld === true ? '正在载入' : typeof ld === 'string' ? '没能载入' : '未载入'}</i>}
                    {st === 'cut' && <i className="fc-wait">没显示完</i>}
                    {tags.map((c) => <i key={c}>{c}</i>)}
                  </span>
                )}
              </span>
              <span className="n-add">+{f.additions}</span><span className="n-del">−{f.deletions}</span>
            </button>
          );
        })}
        {m.extra.map((f) => (
          <button type="button" key={`x:${f.path}`} className={`ch-file bad two ${cur === f.path ? 'on' : ''}`} onClick={() => setSel(f.path)}>
            <span className="fstat s-U" title="内核的文件列表里没有它">?</span>
            <span className="fname two" title={f.path}><b>{reveal(f.path || '（没有名字）')[0]}</b><span className="fchips"><i className="fc-bad">列表之外</i></span></span>
            <span className="n-add">+{f.adds}</span><span className="n-del">−{f.dels}</span>
          </button>
        ))}
        {m.stray.length > 0 && (
          <button type="button" className={`ch-file bad two ${cur === STRAY ? 'on' : ''}`} onClick={() => setSel(STRAY)}>
            <span className="fstat s-U">?</span>
            <span className="fname two"><b>不属于任何文件的行</b><span className="fchips"><i className="fc-bad">{m.stray.length} 行</i></span></span>
          </button>
        )}
        {more > 0 && <div className="note info">还有至少 {more} 个未跟踪的文件没有列出来</div>}
      </div>
      <div className="diff">
        {cur === STRAY ? <StrayPane lines={m.stray} />
          : extra ? <DiffPane key={`x:${extra.path}`} file={extra} notice={<Notice tone="block" text="内核的文件列表里没有这个文件：这一段不算看过。" />} />
            : view ? <FilePane path={cur!} view={view} chips={chips?.[cur!]} marks={marks} load={loads?.[cur!]} onLoad={onLoad} onDrawn={onDrawn} goTo={focus && focus.path === cur && focus.line != null ? { line: focus.line, n: focus.n } : undefined} />
              : <Empty icon={<FileDiff size={20} />} title="选择一个文件" />}
      </div>
    </div>
  );
});

/** One listed file in the right-hand pane, in whatever state the view holds it. Never another file.
 *  Each file gets a pane of its own (keyed by its path): how far one file was drawn, and which of its
 *  long rows were opened, never carry over to the next file chosen (W1). */
function FilePane({ path, view, chips, marks, load, onLoad, onDrawn, goTo }: {
  path: string; view: FileView; chips?: string[]; marks: ReadonlyMap<number, string>; load?: true | string; onLoad?: (path: string) => void; onDrawn?: (path: string) => void;
  goTo?: { line: number; n: number };
}) {
  if (view.state === 'shown') return <DiffPane key={path} file={view.file} chips={chips} marks={marks} onDrawn={onDrawn ? () => onDrawn(path) : undefined} goTo={goTo} />;
  if (view.state === 'mismatch') {
    const text = `显示出来的是 +${view.adds} −${view.dels}，内核记录的是 +${view.wantAdds} −${view.wantDels}：这个文件的改动没有完整画出来，不算看过。`;
    return view.file
      ? <DiffPane key={path} file={view.file} chips={chips} marks={marks} notice={<Notice tone="block" text={text} />} />
      : <PathOnly path={path}><Notice tone="block" text={`内核说这个文件在补丁里，这里却没有它的改动（内核记录的是 +${view.wantAdds} −${view.wantDels}）：不算看过。`} /></PathOnly>;
  }
  if (view.state === 'cut') {
    return view.file
      ? <DiffPane key={path} file={view.file} chips={chips} marks={marks} notice={<Notice tone="attn" text="改动太长，这个文件只显示了前面的部分。" />} />
      : <PathOnly path={path}><Notice tone="attn" text={`改动超过 ${VIEW_KB} KB，这个文件的改动没有显示出来。`} /></PathOnly>;
  }
  // Not loaded yet: it loads when chosen; a failure says why and can be tried again.
  return (
    <PathOnly path={path}>
      <div className="fp-load">
        {load === true ? <span className="spin" /> : <FileDiff size={20} />}
        <div className="fp-t">{load === true ? '正在载入这个文件的改动…' : typeof load === 'string' ? '这个文件的改动没能载入' : '这个文件的改动还没有载入'}</div>
        <div className="fp-s">
          {typeof load === 'string' ? load : view.pages > 1 ? `它比一页长，分 ${view.pages} 页送来。` : '补丁的第一页放不下它，要单独载入。'}
        </div>
        {onLoad && load !== true && <button type="button" className="btn ghost sm" onClick={() => onLoad(path)}><RotateCw size={12} />{typeof load === 'string' ? '重试' : '载入'}</button>}
        {!onLoad && <div className="fp-s">这个版本的内核不送单个文件：它没法在这里看。</div>}
      </div>
    </PathOnly>
  );
}

function PathOnly({ path, children }: { path: string; children: ReactNode }) {
  return (
    <>
      <div className="diff-path mono">{reveal(path)[0]}</div>
      <div className="diff-body plain">{children}</div>
    </>
  );
}

function Notice({ tone, text }: { tone: 'block' | 'attn'; text: string }) {
  return <div className={`dp-notice ${tone}`} role={tone === 'block' ? 'alert' : undefined}>{tone === 'block' ? <TriangleAlert size={13} /> : <FileWarning size={13} />}<span>{text}</span></div>;
}

function StrayPane({ lines }: { lines: string[] }) {
  return (
    <>
      <div className="diff-path mono">不属于任何文件的行</div>
      <div className="diff-body mono">
        <div className="dp-notice block" role="alert"><TriangleAlert size={13} /><span>补丁在第一个文件之前还有内容：这份补丁的格式不对，不算看过。</span></div>
        {lines.map((l, i) => { const r = revealLine(l); return <div key={i} className={`dl meta ${r.hidden ? 'hid' : ''}`}><span className="ln" /><span className="ln" /><span className="sign" /><span className="txt">{r.text || ' '}</span></div>; })}
      </div>
    </>
  );
}

/** A new file, by its git mode. */
const NEW_FILE: Record<string, string> = { '100755': '新文件，是可执行文件', '120000': '新的符号链接', '160000': '新的子模块' };

/** What the header says about the whole file, one sentence each. */
function headFacts(f: DiffFile): string[] {
  const h = f.head;
  const out: string[] = [];
  if (h.untracked) out.push('还没有被 git 跟踪的新文件');
  else if (h.newMode) out.push(own(NEW_FILE, h.newMode) ?? '新文件');
  if (h.deletedMode) out.push('删除了这个文件');
  if (h.oldMode && h.modeTo) out.push(h.modeTo === '100755' ? `文件模式从 ${h.oldMode} 改成 ${h.modeTo}：变成了可执行文件` : `文件模式从 ${h.oldMode} 改成 ${h.modeTo}`);
  if (h.from) out.push(`由 ${reveal(h.from)[0]} 重命名而来`);
  if (f.binary) out.push(f.binaryLines ? `二进制文件，内容不以文字显示（${f.binaryLines} 行编码数据）` : '二进制文件，内容不以文字显示');
  return out;
}

/** One file's diff: its path, what its header says, then its lines as plain text (hidden
 *  characters shown as ⟦U+…⟧), the first ROWS_STEP of them and more on request, a row longer than
 *  ROW_FOLD_SCREENS screens folded until it is opened (src/diff.ts).
 *  marks: added lines (new-file numbers) the core flagged, with what the flag says. */
export const DiffPane = memo(function DiffPane({ file, chips, marks, head, notice, numbers = true, onDrawn, goTo }: {
  file: DiffFile; chips?: string[]; marks?: ReadonlyMap<number, string>; head?: ReactNode; notice?: ReactNode;
  /** Line numbers; off for a snippet (an edit an approval card shows), whose numbers are not the file's. */
  numbers?: boolean;
  /** Called once every row of the file has been drawn and every folded row opened. */
  onDrawn?: () => void;
  /** A line (new-file numbering) to draw and scroll to, asked for at `n`. */
  goTo?: { line: number; n: number };
}) {
  // How far this pane draws, and which folded rows were opened, belong to the file they were set for:
  // another file starts again at its first rows, in the same render, so it is never counted as drawn
  // with rows it never showed (W1).
  const [drawTo, setDrawTo] = useState<{ file: DiffFile; limit: number }>({ file, limit: ROWS_STEP });
  const limit = drawTo.file === file ? drawTo.limit : ROWS_STEP;
  const drawUpTo = (n: number) => setDrawTo((d) => ({ file, limit: Math.max(d.file === file ? d.limit : ROWS_STEP, n) }));
  const [unfolded, setUnfolded] = useState<{ file: DiffFile; rows: ReadonlySet<number> }>({ file, rows: NO_ROWS });
  const opened = unfolded.file === file ? unfolded.rows : NO_ROWS;
  const unfold = (rows: readonly number[]) => setUnfolded((u) => ({ file, rows: new Set([...(u.file === file ? u.rows : NO_ROWS), ...rows]) }));
  const folds = useMemo(() => foldedRows(file), [file]);
  const foldAt = useMemo(() => new Set(folds), [folds]);
  const body = useRef<HTMLDivElement>(null);
  // The row a flag points at is drawn, however far down it is, and brought into view.
  const want = goTo ? file.lines.findIndex((l) => l.kind === 'add' && l.b === goTo.line) : -1;
  useEffect(() => { if (want >= 0) drawUpTo(want + 1); }, [want, goTo?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const wantDrawn = want >= 0 && want < limit;
  useEffect(() => { if (wantDrawn) body.current?.querySelector(`[data-row="${want}"]`)?.scrollIntoView({ block: 'center' }); }, [wantDrawn, want, goTo?.n]);
  // On screen in full: every row drawn, every folded row among them opened, all of it this file's.
  const shut = folds.filter((i) => !opened.has(i));
  const all = limit >= file.lines.length && !shut.length;
  useEffect(() => { if (all) onDrawn?.(); }, [all, file]); // eslint-disable-line react-hooks/exhaustive-deps
  const facts = headFacts(file);
  const rest = file.lines.length - limit;
  return (
    <>
      <div className="diff-path mono">
        {reveal(file.path)[0]}
        {chips?.map((c) => <span key={c} className="dp-chip">{c}</span>)}
        {head}
      </div>
      <div className={`diff-body mono ${numbers ? '' : 'nonum'}`} ref={body}>
        {notice}
        {facts.map((t) => <div key={t} className="dl-fact">{t}</div>)}
        {shut.length > 1 && (
          <div className="dl-folds">
            <FileWarning size={13} /><span>{`这个文件有 ${shut.length} 行长得要翻好几屏，先折起来了：每一行都要展开看过，才算看完。`}</span>
            <button type="button" className="linkbtn" onClick={() => unfold(shut)}>全部展开</button>
          </div>
        )}
        {file.lines.slice(0, limit).map((l, i) => (
          <DiffRow
            key={i} row={i} l={l} mark={marks && l.kind === 'add' && l.b != null ? marks.get(l.b) : undefined}
            fold={foldAt.has(i) && !opened.has(i) ? () => unfold([i]) : undefined}
          />
        ))}
        {rest > 0 && (
          <div className="dl-more-row">
            <button type="button" className="dl-more" onClick={() => drawUpTo(limit + ROWS_STEP)}>
              显示后面 {Math.min(rest, ROWS_STEP)} 行<span className="dim">（这个文件还有 {rest} 行没显示）</span>
            </button>
            {rest > ROWS_STEP && <button type="button" className="dl-more all" onClick={() => drawUpTo(file.lines.length)}>全部显示</button>}
          </div>
        )}
      </div>
    </>
  );
});

/** One row of a diff: plain text, hidden characters marked, a CR+LF line end not shown. `mark`:
 *  what the core's flag on this line says. `fold`: the row is longer than ROW_FOLD_SCREENS screens;
 *  only its first screen is drawn, and the call opens it. */
export function DiffRow({ l, mark, row, fold }: { l: DiffFile['lines'][number]; mark?: string; row?: number; fold?: () => void }) {
  const r = l.kind === 'meta' && l.text === '\\ No newline at end of file' ? { text: '（文件在这里结束，末尾没有换行）', hidden: false } : revealLine(l.text);
  const hot = r.hidden || mark != null;
  const num = l.kind !== 'hunk' && l.kind !== 'meta';
  return (
    <div className={`dl ${l.kind} ${hot ? 'hid' : ''} ${fold ? 'folded' : ''}`} title={rowTip(r.hidden, mark)} data-row={row}>
      <span className="ln">{num && l.kind !== 'add' ? l.a ?? '' : ''}</span>
      <span className="ln">{num && l.kind !== 'del' ? l.b ?? '' : ''}</span>
      <span className="sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''}</span>
      {fold ? (
        <span className="txt">
          {revealLine(drawnHead(l.text, ROW_FOLD_HEAD)).text}…
          <button type="button" className="dl-unfold" onClick={fold}><ChevronsDown size={12} />{`展开这一行（${rowChars(l.text)} 个字符）`}</button>
        </span>
      ) : <span className="txt">{r.text || ' '}</span>}
    </div>
  );
}
