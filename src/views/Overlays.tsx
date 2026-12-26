// Modal surfaces: settings and the Ctrl+K command palette.
import { ArrowUpRight, Bot, CornerDownLeft, EyeOff, FolderOpen, Hand, KeyRound, ListChecks, Plus, Search, Settings, ShieldCheck, Sparkles, UsersRound, X } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, type Project, type ProviderInfo, type Role, type Status, type UnloadedRun } from '../api';
import { ProjectGlyph } from '../agents';
import { useI18n } from '../i18n/react';
import { shownName } from '../runinfo';
import { isLive, STATE_LABEL, type TaskView } from '../state';
import { composing, Kbd, Orb, Switch } from '../ui';
import { folderName } from '../util';
import { EvidenceRulesPane, RULES_MODAL_WIDTH, type RelTarget } from './EvidenceRules';
import { ProvidersPane } from './Providers';
import { RolesPane } from './Roles';

/** `width`: pixels, or a CSS length (the settings dialog widens for the evidence rules' table). */
function Modal({ title, onClose, children, width = 520, className = '' }: { title: ReactNode; onClose: () => void; children: ReactNode; width?: number | string; className?: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing) onClose(); };   // while an input method composes, Esc cancels the composition, not the dialog
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal glass ${className}`} style={{ width }} role="dialog" aria-modal="true">
        <div className="modal-head">
          <div className="modal-title">{title}</div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}><X size={15} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Runs whose record did not load at start (P0-11): the core kept their tree and ref; here is
 *  where they are. Nothing is deleted from here: what the core could not read, the user reads. */
export function UnloadedRunsModal({ runs, onClose, onError }: { runs: UnloadedRun[]; onClose: () => void; onError: (m: string) => void }) {
  return (
    <Modal title={<>有 {runs.length} 个运行的记录读不出来</>} onClose={onClose} width={620} className="unloaded">
      <p className="ul-lede">这些运行的记录文件坏了、格式比这个版本新，或者不见了。内核没有删它们的工作区和分支引用：工作还在，先看看再决定留不留。</p>
      <ul className="ul-list">
        {runs.map((r) => (
          <li key={r.id}>
            <div className="ul-top"><b className="mono">{r.id}</b><span className="grow" /><button type="button" className="btn ghost sm" onClick={() => api.revealUnloadedRun(r.id).catch((e) => onError(String(e)))}><FolderOpen size={12} />打开文件夹</button></div>
            <div className="ul-row"><span>工作区</span><code>{r.tree ?? '已经不在了'}</code></div>
            <div className="ul-row"><span>运行记录</span><code>{r.folder}</code></div>
            {r.patch && <div className="ul-row"><span>补丁</span><code>{r.patch}</code></div>}
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export type SettingsTab = 'models' | 'roles' | 'rules' | 'privacy' | 'data';

/** `rel`: a model's reliability fold to open on the models tab (docs/anti-laziness-spec.md §5.4). `onAgents`: Settings →
 *  「Agent」 (runtime-spec §8.6) is the Agents page itself, which it opens. */
export function SettingsModal({ status, providers, roles, projects, projectId, privacy, onPrivacy, onClose, onChanged, onRolesChanged, onError, onAgents, initialTab = 'models', rel }: {
  status: Status | null; providers: ProviderInfo[]; roles: Role[]; projects: Project[]; projectId?: string; privacy: boolean; onPrivacy: (v: boolean) => void; onClose: () => void;
  onChanged: () => void; onRolesChanged: () => void; onError: (m: string) => void; onAgents: () => void; initialTab?: SettingsTab; rel?: RelTarget | null;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const tabs: { id: SettingsTab; label: string; icon: ReactNode }[] = [
    { id: 'models', label: '模型服务', icon: <Sparkles size={14} /> },
    { id: 'roles', label: '角色', icon: <UsersRound size={14} /> },
    { id: 'rules', label: t('ev.rules.title'), icon: <ListChecks size={14} /> },
    { id: 'privacy', label: '隐私', icon: <EyeOff size={14} /> },
    { id: 'data', label: '数据', icon: <FolderOpen size={14} /> },
  ];
  return (
    <Modal title={<><Settings size={15} />设置</>} onClose={onClose} width={tab === 'rules' ? RULES_MODAL_WIDTH : 860} className="settings ev-set">
      <div className="set-layout">
        <nav className="set-nav">
          {tabs.map((x) => (
            <Fragment key={x.id}>
              <button type="button" className={tab === x.id ? 'on' : ''} data-tab={x.id} onClick={() => setTab(x.id)}>{x.icon}{x.label}</button>
              {/* the agents beside the model services they run on: a page of its own, which this opens */}
              {x.id === 'models' && <button type="button" className="set-nav-go" data-tab="agents" onClick={onAgents}><Bot size={14} />{t('agents.title')}<ArrowUpRight size={12} className="set-nav-out" aria-hidden="true" /></button>}
            </Fragment>
          ))}
          <div className="set-nav-note"><KeyRound size={12} />key 用 Windows DPAPI 加密保存在本机。agent 只拿到一次性令牌，网关在请求离开本机前才换成真实 key。</div>
        </nav>
        <div className="set-body">
          {tab === 'models' && <ProvidersPane providers={providers} project={projectId ?? null} rel={rel} onChanged={onChanged} onError={onError} />}
          {tab === 'rules' && <EvidenceRulesPane projects={projects} onError={onError} />}
          {tab === 'roles' && <RolesPane roles={roles} providers={providers} projects={projects} projectId={projectId} factor={status?.fast_price_factor ?? null} onChanged={onRolesChanged} onError={onError} />}
          {tab === 'privacy' && (
            <section className="set-sec row first">
              <div>
                <div className="set-title"><EyeOff size={14} />防截屏</div>
                <p className="set-desc">开启后，截图、录屏和远程桌面看到的这个窗口是黑的，防止代码和 key 经屏幕泄露。</p>
              </div>
              <Switch checked={privacy} onChange={onPrivacy} label="防截屏" />
            </section>
          )}
          {tab === 'data' && (
            <section className="set-sec first">
              <div className="set-title"><FolderOpen size={14} />数据目录</div>
              <p className="set-desc">审计链、任务记录、项目记忆（memory.json）、角色、加密的 key 和模型服务配置都在这里。</p>
              <code className="pathbox">{status?.data_dir}</code>
            </section>
          )}
        </div>
      </div>
    </Modal>
  );
}

type Cmd = { id: string; label: string; hint?: string; icon: ReactNode; run: () => void; keys?: string };

export function Palette({ tasks, projects, onClose, onSelect, onProject, onNew, onSettings, onRoles, onRules, onPrivacy, privacy, onVerify, onInspector, onAgents }: {
  tasks: TaskView[]; projects: Project[]; onClose: () => void; onSelect: (id: string) => void; onProject: (id: string) => void; onNew: () => void; onSettings: () => void;
  /** Opens the Agents page (runtime-spec §8.6). */
  onAgents: () => void;
  onRoles: () => void; onPrivacy: () => void; privacy: boolean; onVerify: () => void;
  /** Opens Settings → 证据规则 (docs/anti-laziness-spec.md §5.4). */
  onRules: () => void;
  /** Opens the inspector (its overlay while it is tucked away), or moves focus into it. */
  onInspector: () => void;
}) {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const cmds = useMemo<Cmd[]>(() => {
    const base: Cmd[] = [
      { id: 'new', label: '新任务', icon: <Plus size={14} />, run: onNew, keys: 'Ctrl N' },
      { id: 'inspector', label: '审批、网络和审计', icon: <Hand size={14} />, run: onInspector, keys: 'Ctrl I' },
      { id: 'verify', label: '校验审计链', icon: <ShieldCheck size={14} />, run: onVerify },
      { id: 'privacy', label: privacy ? '关闭防截屏' : '开启防截屏', icon: <EyeOff size={14} />, run: onPrivacy },
      { id: 'settings', label: '设置', icon: <Settings size={14} />, run: onSettings, keys: 'Ctrl ,' },
      { id: 'agents', label: t('agents.title'), icon: <Bot size={14} />, run: onAgents },
      { id: 'roles', label: '管理角色', icon: <UsersRound size={14} />, run: onRoles },
      { id: 'rules', label: t('ev.rules.title'), icon: <ListChecks size={14} />, run: onRules },
    ];
    const ps: Cmd[] = projects.map((p) => ({ id: 'p:' + p.id, label: p.name, hint: `项目 · ${p.root}`, icon: <ProjectGlyph project={p} size={16} />, run: () => onProject(p.id) }));
    const ts: Cmd[] = tasks.map((t) => ({
      id: t.id, label: shownName(t.name), hint: `${folderName(t.worktree)} · ${STATE_LABEL[t.state] ?? t.state}`,
      icon: <Orb state={isLive(t.state) ? 'running' : t.state === 'failed' ? 'fail' : 'idle'} size={8} />, run: () => onSelect(t.id),
    }));
    const all = [...ps, ...ts, ...base];
    const n = q.trim().toLowerCase();
    return n ? all.filter((c) => c.label.toLowerCase().includes(n) || c.hint?.toLowerCase().includes(n)) : all;
  }, [q, tasks, projects, privacy, onNew, onVerify, onPrivacy, onSettings, onSelect, onProject, onRoles, onRules, onInspector, onAgents, t]);

  useEffect(() => setI(0), [q]);
  useEffect(() => { list.current?.querySelector('.pal-item.on')?.scrollIntoView({ block: 'nearest' }); }, [i]);
  const go = (c: Cmd | undefined) => { if (c) { onClose(); c.run(); } };

  return (
    <div className="scrim top" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette glass" role="dialog" aria-modal="true">
        <label className="pal-input">
          <Search size={15} />
          <input
            autoFocus
            value={q}
            placeholder="搜索项目、任务或命令"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (composing(e)) return;   // the keys belong to the input method while it composes
              if (e.key === 'ArrowDown') { e.preventDefault(); setI((v) => Math.min(cmds.length - 1, v + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setI((v) => Math.max(0, v - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); go(cmds[i]); }
              else if (e.key === 'Escape') onClose();
            }}
          />
          <Kbd>Esc</Kbd>
        </label>
        <div className="pal-list" ref={list}>
          {cmds.map((c, k) => (
            <button type="button" key={c.id} className={`pal-item ${k === i ? 'on' : ''}`} onMouseEnter={() => setI(k)} onClick={() => go(c)}>
              <span className="pal-ic">{c.icon}</span>
              <span className="pal-label">{c.label}</span>
              {c.hint && <span className="pal-hint">{c.hint}</span>}
              <span className="grow" />
              {c.keys ? <Kbd>{c.keys}</Kbd> : k === i ? <CornerDownLeft size={13} className="dim" /> : null}
            </button>
          ))}
          {!cmds.length && <div className="pal-none">没有匹配的结果</div>}
        </div>
      </div>
    </div>
  );
}
