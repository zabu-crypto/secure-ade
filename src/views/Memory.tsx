// Project memory: what agents may know about a project, where each entry came from, and the
// inbox where agent proposals wait for you. Nothing an agent proposes reaches a prompt until
// you approve it here (or in the inspector).
import { Check, CheckCheck, LockKeyhole, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api, reveal, type Memory, type MemoryKind, type Project, type Role } from '../api';
import { shownName } from '../runinfo';
import { Flags, KIND, KindChip, stale, trustOf, USER_KINDS, verifiedText, hueStyle, RoleIcon } from '../agents';
import { Badge, composing, Empty, Switch } from '../ui';
import { ago, elapsed } from '../util';

/** Memory text is shown as plain text, with invisible / direction-changing characters made visible. */
function MemText({ text }: { text: string }) {
  const [shown, hidden] = reveal(text);
  return (
    <>
      {hidden && <div className="hidden-warn">含有不可见或改变方向的字符，已标为 ⟦U+…⟧</div>}
      <div className="mc-text">{shown}</div>
    </>
  );
}

export function ProposalCard({ m, projectName, onError, onOpenTask }: { m: Memory; projectName?: string; onError: (e: string) => void; onOpenTask?: (id: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.text);
  const [busy, setBusy] = useState(false);
  const handoff = m.kind === 'handoff';
  const decide = (approve: boolean) => {
    setBusy(true);
    api.decideMemory(m.id, approve, editing && approve ? text : undefined).catch((e) => { onError(String(e)); setBusy(false); });
  };
  return (
    <div className="mcard proposal">
      <div className="mc-top">
        <KindChip kind={m.kind} />
        {projectName && <span className="mc-proj">{projectName}</span>}
        <span className="grow" />
        <span className="dim small">{ago(m.created_ms)}</span>
      </div>
      {handoff
        ? <HandoffBody m={m} compact />
        : editing
          ? <textarea className="mc-edit" value={text} autoFocus onChange={(e) => setText(e.target.value)} rows={Math.min(8, Math.max(2, text.split('\n').length + 1))} />
          : <MemText text={m.text} />}
      <div className="mc-src">
        {handoff ? '任务结束时由内核记录；任务用过网页，所以要你确认后才带给下一个任务' : (
          <>agent 在 {m.source.task_id && onOpenTask
            ? <button type="button" className="linkbtn" onClick={() => onOpenTask(m.source.task_id!)}>「{shownName(m.source.task_name ?? '')}」</button>
            : <b>「{m.source.task_name != null ? shownName(m.source.task_name) : '任务'}」</b>} 里提议</>
        )}
      </div>
      <Flags flags={m.flags} />
      <div className="mc-actions">
        <button type="button" className="btn sm deny" disabled={busy} onClick={() => decide(false)}><X size={13} />拒绝</button>
        <span className="grow" />
        {!handoff && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => { setEditing((v) => !v); setText(m.text); }}>{editing ? '取消修改' : <><Pencil size={12} />修改</>}</button>}
        <button type="button" className="btn sm allow" disabled={busy || (editing && !text.trim())} onClick={() => decide(true)}><Check size={13} />{editing ? '改好并采纳' : '采纳'}</button>
      </div>
    </div>
  );
}

function MemoryCard({ m, onError }: { m: Memory; onError: (e: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.text);
  const [confirmDel, setConfirmDel] = useState(false);
  const k = KIND[m.kind];
  const Icon = k.icon;
  const trust = trustOf(m);
  const old = stale(m);
  const fail = (e: unknown) => onError(String(e));
  const save = (patch: Partial<Pick<Memory, 'text' | 'no_third_party'>>) =>
    api.saveMemory({ id: m.id, project: m.project, kind: m.kind, text: patch.text ?? m.text, no_third_party: patch.no_third_party ?? m.no_third_party })
      .then(() => setEditing(false)).catch(fail);
  return (
    <div className={`mcard ${old ? 'stale' : ''} ${editing ? 'editing' : ''}`}>
      <span className="mc-ic" style={hueStyle(k.hue)}><Icon size={14} /></span>
      <div className="mc-body">
        {editing
          ? <textarea className="mc-edit" value={text} autoFocus onChange={(e) => setText(e.target.value)} rows={Math.min(8, Math.max(2, text.split('\n').length + 1))} />
          : <MemText text={m.text} />}
        <div className="mc-meta">
          <Badge tone={trust.tone}>{trust.label}</Badge>
          {m.source.by === 'agent' && m.source.task_name && <span>来自「{shownName(m.source.task_name)}」</span>}
          {m.project === null && <span>所有项目</span>}
          <span>用过 {m.used} 次</span>
          <span className={old ? 'attn' : ''}>{old ? '超过 30 天没确认，可能过时' : verifiedText(m)}</span>
          {m.no_third_party && <span className="priv"><LockKeyhole size={11} />不发给第三方</span>}
          {m.source.by !== 'user' && <Flags flags={m.flags} />}
        </div>
        {editing && (
          <div className="mc-actions">
            <span className="grow" />
            <button type="button" className="btn sm ghost" onClick={() => { setEditing(false); setText(m.text); }}>取消</button>
            <button type="button" className="btn sm primary" disabled={!text.trim()} onClick={() => save({ text })}>保存</button>
          </div>
        )}
      </div>
      {!editing && (
        <div className="mc-tools">
          <button type="button" className="icon-btn" title="仍然有效" aria-label="确认仍然有效" onClick={() => api.reconfirmMemory(m.id).catch(fail)}><CheckCheck size={14} /></button>
          <button type="button" className={`icon-btn ${m.no_third_party ? 'on' : ''}`} title={m.no_third_party ? '允许发给第三方服务' : '不发给第三方服务'} aria-label="切换是否发给第三方服务" onClick={() => save({ no_third_party: !m.no_third_party })}><LockKeyhole size={14} /></button>
          <button type="button" className="icon-btn" title="修改" aria-label="修改" onClick={() => setEditing(true)}><Pencil size={14} /></button>
          {confirmDel
            ? <button type="button" className="btn sm danger-ghost" onClick={() => api.deleteMemory(m.id).catch(fail)} onMouseLeave={() => setConfirmDel(false)}>确认删除</button>
            : <button type="button" className="icon-btn" title="删除" aria-label="删除" onClick={() => setConfirmDel(true)}><Trash2 size={14} /></button>}
        </div>
      )}
    </div>
  );
}

export function MemoryComposer({ project, onError, onSaved }: { project: Project; onError: (e: string) => void; onSaved?: () => void }) {
  const [kind, setKind] = useState<MemoryKind>('convention');
  const [text, setText] = useState('');
  const [priv, setPriv] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    api.saveMemory({ project: kind === 'preference' ? null : project.id, kind, text, no_third_party: priv })
      .then(() => { setText(''); onSaved?.(); })
      .catch((e) => onError(String(e)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="mcompose">
      <div className="kindpick">
        {USER_KINDS.map((k) => {
          const Icon = KIND[k].icon;
          return (
            <button type="button" key={k} className={k === kind ? 'on' : ''} style={hueStyle(KIND[k].hue)} onClick={() => setKind(k)} title={KIND[k].hint}>
              <Icon size={12} />{KIND[k].label}
            </button>
          );
        })}
      </div>
      <textarea
        value={text}
        rows={2}
        placeholder={`${KIND[kind].hint}${kind === 'preference' ? '' : `（只属于 ${project.name}）`}`}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !composing(e)) { e.preventDefault(); save(); } }}
      />
      <div className="mcompose-foot">
        <Switch checked={priv} onChange={setPriv} label="不发给第三方服务" />
        <span className="dim small">不发给第三方服务<span className="dim">（Anthropic 和本机模型照常）</span></span>
        <span className="grow" />
        <button type="button" className="btn sm primary" disabled={!text.trim() || busy} onClick={save}><Plus size={13} />记下</button>
      </div>
    </div>
  );
}

/** How a task or a run ended, as its handoff records it (lib.rs write_handoff, runs.rs run_handoff). */
export const HANDOFF_STATE: Record<string, { text: string; tone: '' | 'ok' | 'fail' }> = {
  ended: { text: '已结束', tone: 'ok' }, failed: { text: '出错退出', tone: 'fail' }, stopped: { text: '已停止', tone: '' },
  applied: { text: '已应用', tone: 'ok' }, kept: { text: '已保留为分支', tone: 'ok' }, discarded: { text: '已放弃', tone: '' },
};
const stateOf = (s: string) => HANDOFF_STATE[s] ?? { text: s, tone: '' as const };

/** A handoff: the core's facts (files, checks, refusals, and for a run its last review), then the
 *  agent's own words. Those words reach no later prompt and no memory search until the user has read
 *  them here and confirmed them (CONF-11): shown whole as plain text, hidden characters marked. */
export function HandoffBody({ m, compact, role, onError }: { m: Memory; compact?: boolean; role?: Role; onError?: (e: string) => void }) {
  const [busy, setBusy] = useState(false);
  const h = m.handoff;
  if (!h) return null;
  const [title, ...rest] = m.text.split('：');
  const req = rest.join('：');
  const st = stateOf(h.state);
  const [said, hidden] = reveal(h.summary);
  const confirm = () => {
    setBusy(true);
    api.confirmHandoff(m.id).catch((e) => onError?.(String(e))).finally(() => setBusy(false));
  };
  return (
    <div className="hbody">
      {!compact && (
        <div className="hb-top">
          <b>{title}</b>
          <span className={`state-tag ${st.tone}`}>{st.text}</span>
          {role && <span className="hb-role"><RoleIcon role={role} size={11} />{role.name}</span>}
        </div>
      )}
      {compact && <div className="mc-text"><b>{title}</b></div>}
      {req && <div className="hb-req">{req}</div>}
      <div className="hb-facts">
        {h.files.length > 0
          ? <span className="hb-files">{h.files.slice(0, compact ? 3 : 6).map((f) => <code key={f} title={reveal(f)[0]}>{reveal(f.split('/').pop() ?? f)[0]}</code>)}{h.files.length > (compact ? 3 : 6) && <span className="dim">+{h.files.length - (compact ? 3 : 6)}</span>}</span>
          : <span className="dim">没有记录到文件改动</span>}
        {h.checks.map((c) => (
          <span key={c.id} className={`ck ${c.ok ? 'ok' : 'bad'}`} title={`${elapsed(c.ms)}${c.timed_out ? ' · 超时' : ''}`}>{c.ok ? <Check size={11} /> : <X size={11} />}{c.id}</span>
        ))}
        {h.denied > 0 && <span className="hb-denied">拦截 {h.denied}</span>}
        {h.turns != null && <span className="dim">{h.turns} 轮</span>}
        {h.cost_usd != null && <span className="dim mono">${h.cost_usd.toFixed(3)}</span>}
      </div>
      {h.facts && !compact && <div className="hb-core"><span className="hb-sum-label">内核记下的，会带给之后的任务</span><span className="mono">{reveal(h.facts)[0]}</span></div>}
      {h.summary && (
        <div className={`hb-sum ${h.confirmed ? 'ok' : ''}`}>
          <span className="hb-sum-label">{h.confirmed ? 'agent 自述 · 你确认过，之后的任务会看到' : 'agent 自述 · 未经验证 · 确认前不会带给之后的任务'}</span>
          {hidden && <span className="hidden-warn">含有不可见或改变方向的字符，已标为 ⟦U+…⟧</span>}
          <span className="hb-said">{compact && said.length > 140 ? `${said.slice(0, 140)}…` : said}</span>
          {!compact && !h.confirmed && onError && (
            <button type="button" className="btn sm ghost hb-confirm" disabled={busy} onClick={confirm} title="确认之后，这段话会作为它自己的话（未经验证）带给这个项目之后的任务">
              <CheckCheck size={12} />我读过了，让之后的任务看到这段话
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function MemoryBoard({ project, memories, onError, onOpenTask }: { project: Project; memories: Memory[]; onError: (e: string) => void; onOpenTask: (id: string) => void }) {
  const [kind, setKind] = useState<MemoryKind | 'all'>('all');
  const [q, setQ] = useState('');
  const [showRejected, setShowRejected] = useState(false);
  const mine = useMemo(() => memories.filter((m) => m.kind !== 'handoff' && (m.project === project.id || m.project === null)), [memories, project.id]);
  const pending = memories.filter((m) => m.status === 'pending' && m.project === project.id);
  const rejected = mine.filter((m) => m.status === 'rejected');
  const active = mine.filter((m) => m.status === 'active');
  const shown = (showRejected ? rejected : active)
    .filter((m) => kind === 'all' || m.kind === kind)
    .filter((m) => !q.trim() || m.text.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => USER_KINDS.indexOf(a.kind) - USER_KINDS.indexOf(b.kind) || b.created_ms - a.created_ms);
  const groups = USER_KINDS.map((k) => ({ k, items: shown.filter((m) => m.kind === k) })).filter((g) => g.items.length);

  return (
    <div className="mboard">
      {pending.length > 0 && (
        <section className="inbox">
          <div className="sec-head attn"><span className="dotlive" />待你确认 · {pending.length}<span className="sec-sub">agent 的提议只有你采纳后，才会带给以后的任务</span></div>
          <div className="inbox-grid">
            {pending.map((m) => <ProposalCard key={m.id} m={m} onError={onError} onOpenTask={onOpenTask} />)}
          </div>
        </section>
      )}

      <MemoryComposer project={project} onError={onError} />

      <div className="mfilter">
        <button type="button" className={`fpill ${kind === 'all' ? 'on' : ''}`} onClick={() => setKind('all')}>全部<span>{(showRejected ? rejected : active).length}</span></button>
        {USER_KINDS.map((k) => {
          const n = (showRejected ? rejected : active).filter((m) => m.kind === k).length;
          if (!n) return null;
          return <button type="button" key={k} className={`fpill ${kind === k ? 'on' : ''}`} style={hueStyle(KIND[k].hue)} onClick={() => setKind(k)}>{KIND[k].label}<span>{n}</span></button>;
        })}
        <span className="grow" />
        <label className="msearch"><Search size={12} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索记忆" spellCheck={false} /></label>
        {rejected.length > 0 && <button type="button" className={`fchip ${showRejected ? 'on' : ''}`} onClick={() => setShowRejected((v) => !v)}>已拒绝 {rejected.length}</button>}
      </div>

      {groups.length === 0 && (
        <Empty
          icon={<Search size={20} />}
          title={active.length ? '没有匹配的记忆' : '这个项目还没有记忆'}
          hint={active.length ? undefined : '写下构建命令、代码约定或踩过的坑，以后的每个任务都会带上；agent 也会在工作中提议，你确认后才生效。'}
        />
      )}
      {groups.map((g) => (
        <section key={g.k} className="mgroup">
          <div className="mg-head" style={hueStyle(KIND[g.k].hue)}><KindChip kind={g.k} /><span className="dim">{KIND[g.k].hint}</span></div>
          <div className="mlist">
            {g.items.map((m) => <MemoryCard key={m.id} m={m} onError={onError} />)}
          </div>
        </section>
      ))}
    </div>
  );
}
