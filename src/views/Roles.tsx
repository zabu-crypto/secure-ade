// Settings → 角色. A role is a different kind of agent: its own instructions, and limits the
// policy engine enforces (read-only, which files it may write, shell, web, memory proposals).
// Built-in roles are fixed; copy one to make your own.
import { Bot, Copy, Gauge, Globe, Lock, Pencil, Plus, ShieldCheck, SlidersHorizontal, SquareTerminal, Trash2, Waypoints, X, Zap } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { api, reveal, type EditMode, type Project, type ProviderInfo, type Role, type RuntimeStatus } from '../api';
import { hueOf, hueStyle, ROLE_ICONS, RoleIcon } from '../agents';
import type { RuleList } from '../rules';
import { ROLE_LIMITS } from '../runinfo';
import { effortName, roleControls, ROLE_CONTROLS_DEFAULT } from '../controls';
import { useI18n } from '../i18n/react';
import { authLabel, authOf, chosenOf, roleLacks, type Label, type RuntimeChoice, type WithChoice } from '../runtimes';
import { Tip } from '../tip';
import { composing, Switch } from '../ui';
import { RuntimeGlyph } from './Agents';
import { RoleControlRows } from './Controls';
import { RuleCount, RuleCountsNote, useRuleMatches, type RuleCounts } from './RuleCounts';
import { useRuntimeLabel, useRuntimes } from './Task';

/** The 「Agent」 field of a role, a project, a pipeline stage and a lane (runtime-spec §8.3): inherit, or one runtime by its
 *  monogram and name, as a row of chips (a runtime that is not installed is offered only while it is the one named); one
 *  that cannot serve here is off, with its reason as its tooltip (a read-only role, a stage, §2.3); and the auth mode as
 *  a two-way switch where the chosen runtime's entry offers both (§8.3 step 2: unset, the first of its order that is
 *  ready, which the switch shows). */
export function AgentField({ list, value, onChange, label, inherit, unfit }: {
  list: readonly RuntimeStatus[]; value: RuntimeChoice | null | undefined; onChange: (c: RuntimeChoice | null) => void;
  /** The field's name, for the group. */
  label: string;
  /** The inherit chip: its words, and what comes before them (the monogram of what it resolves to now, a lane's badge). */
  inherit: { label: string; lead?: ReactNode };
  /** Why a runtime cannot be chosen here, as text; null where it can. */
  unfit?: (s: RuntimeStatus) => string | null;
}) {
  const { t } = useI18n();
  const name = useRuntimeLabel(list);
  const text = (l: Label) => ('k' in l ? (t as (k: string) => string)(l.k) : reveal(l.data)[0]);
  const chosen = value ? list.find((s) => s.id === value.id) : undefined;
  return (
    <div className="agent-field rt-agent-field">
      <div className="provpick" role="radiogroup" aria-label={label}>
        <button type="button" role="radio" aria-checked={!value} className={`pp ${value ? '' : 'on'}`} data-runtime="" onClick={() => onChange(null)}>
          {inherit.lead}{inherit.label}
        </button>
        {list.filter((s) => chosenOf(s) || s.id === value?.id).map((s) => {
          const why = unfit?.(s) ?? null;
          const on = value?.id === s.id;
          return (
            <Tip key={s.id} lines={why ? [why] : []}>
              {(d) => (
                <button
                  type="button" role="radio" aria-checked={on} aria-disabled={why ? true : undefined} aria-describedby={d} data-runtime={s.id}
                  className={`pp ${on ? 'on' : ''} ${why ? 'off' : ''}`} onClick={() => { if (!why) onChange({ id: s.id, auth: null }); }}
                >
                  <RuntimeGlyph glyph={s.glyph} size={16} />{name(s.id)}
                  {/* not ready: a task of it would be refused with its reason (the composer says it) */}
                  {!s.ready && <span className="pdot attn" aria-hidden="true" />}
                </button>
              )}
            </Tip>
          );
        })}
      </div>
      {value && chosen && chosen.auth.length > 1 && (
        <div className="seg sm" role="radiogroup" aria-label={name(chosen.id)}>
          {chosen.auth.map((a) => {
            const on = authOf(chosen, value.auth) === a.mode;
            return <button type="button" role="radio" aria-checked={on} key={a.mode} className={on ? 'on' : ''} data-mode={a.mode} onClick={() => onChange({ id: chosen.id, auth: a.mode })}>{text(authLabel(a.mode))}</button>;
          })}
        </div>
      )}
    </div>
  );
}

const BLANK: Role = {
  id: '', name: '新角色', icon: 'bot', summary: '', prompt: '', edit: 'auto', writable: [], protect: [], web: false, shell: 'ask',
  propose_memory: true, provider: null, model: null, builtin: false, ...ROLE_CONTROLS_DEFAULT,
};

const EDIT_TEXT: Record<EditMode, string> = { auto: '可以，自动放行', ask: '可以，每次审批', none: '只读' };

/** A role's path rules: editable chips, or (a built-in role) plain values. Under each rule, what it
 *  matches in the project counted in (GP-11): a rule that matches nothing is a warning. */
function Globs({ value, onChange, placeholder, readOnly, list, counts: c, empty }: {
  value: string[]; onChange: (v: string[]) => void; placeholder: string; readOnly?: boolean; list: RuleList; counts: RuleCounts; empty: string;
}) {
  const [draft, setDraft] = useState('');
  const counts = c.counts;
  const add = () => {
    const g = draft.trim();
    if (g && !value.includes(g)) onChange([...value, g]);
    setDraft('');
  };
  if (readOnly) {
    return (
      <div className="globs-ro">
        {value.length ? value.map((g) => (
          <div key={g} className="gro-row"><code>{g}</code><RuleCount m={counts.get(g)} list={list} /></div>
        )) : <span className="gro-none">{empty}</span>}
        {value.length > 0 && <RuleCountsNote c={c} rules={value} list={list} />}
      </div>
    );
  }
  return (
    <>
      <div className="hosted">
        {value.map((g) => (
          <span key={g} className="hostchip">
            {g}
            <button type="button" aria-label={`移除 ${g}`} onClick={() => onChange(value.filter((x) => x !== g))}><X size={11} /></button>
          </span>
        ))}
        <input
          value={draft} placeholder={value.length ? '添加' : placeholder} spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !composing(e)) { e.preventDefault(); add(); } }}
          onBlur={add}
        />
      </div>
      {value.length > 0 && (
        <div className="rule-counts">
          {value.map((g) => <div key={g} className="rc-row"><code>{g}</code><RuleCount m={counts.get(g)} list={list} /></div>)}
          <RuleCountsNote c={c} rules={value} list={list} />
        </div>
      )}
    </>
  );
}

export function RolesPane({ roles, providers, projects, projectId, factor, onChanged, onError }: {
  roles: Role[]; providers: ProviderInfo[]; projects: Project[]; projectId?: string; onChanged: () => void; onError: (m: string) => void;
  /** What fast mode costs (Status.fast_price_factor); a core that does not say has the switch without the figure. */
  factor: number | null;
}) {
  const { t, tx, err, locale } = useI18n();
  const [sel, setSel] = useState<string>(roles[0]?.id ?? '');
  // The project whose files the rules are counted in (GP-11): the one in view when Settings opened.
  const [countIn, setCountIn] = useState<string>(projectId ?? projects[0]?.id ?? '');
  const [draft, setDraft] = useState<Role | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const current = roles.find((r) => r.id === sel);
  const r = draft ?? current;
  useEffect(() => { setConfirmDel(false); }, [sel]);
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(current);
  const ro = !!r?.builtin;
  const set = (patch: Partial<Role>) => r && setDraft({ ...r, ...patch });
  const counts = useRuleMatches(countIn || null, r && r.edit !== 'none' ? [...r.writable, ...r.protect] : []);
  const provider = providers.find((x) => x.id === r?.provider);
  // the role's 「Agent」 (runtime-spec §8.3): a read-only role cannot name a runtime that can neither gate, switch off nor
  // contain writes; the modes the role turns on that its runtime lacks are said under them
  const runtimes = useRuntimes();
  const runtimeName = useRuntimeLabel(runtimes);
  const choice = (r as (Role & WithChoice) | undefined)?.runtime ?? null;
  const roleRuntime = choice ? runtimes?.find((s) => s.id === choice.id) : undefined;
  const lacks = r && roleRuntime ? roleLacks(roleRuntime, roleControls(r)) : [];

  const copy = (from: Role) => {
    setSel('');
    setDraft({ ...from, id: '', builtin: false, name: `${from.name}（副本）`.slice(0, 16) });
  };
  const save = () => {
    if (!draft) return;
    // a refusal of a step-5 core is a code (role.effort_order …), read from the catalog; an older sentence is shown as it is
    api.saveRole(draft).then((saved) => { setDraft(null); setSel(saved.id); onChanged(); }).catch((e) => onError(err(e)));
  };
  const remove = () => {
    if (!current) return;
    api.deleteRole(current.id).then(() => { setDraft(null); setSel(roles[0]?.id ?? ''); onChanged(); }).catch((e) => onError(String(e)));
  };

  return (
    <div className="prov">
      <div className="prov-list">
        {roles.map((x) => (
          <button type="button" key={x.id} className={`prov-item ${x.id === sel && !(draft && !draft.id) ? 'on' : ''}`} onClick={() => { setDraft(null); setSel(x.id); }}>
            <RoleIcon role={x} size={13} />
            <span className="pi-text"><span className="pi-name">{x.name}</span><span className="pi-sub">{x.builtin ? '内置' : '自定义'}{x.edit === 'none' ? ' · 只读' : x.writable.length ? ' · 限定文件' : ''}</span></span>
          </button>
        ))}
        {draft && !draft.id && (
          <button type="button" className="prov-item on">
            <RoleIcon role={draft} size={13} />
            <span className="pi-text"><span className="pi-name">{draft.name || '新角色'}</span><span className="pi-sub">未保存</span></span>
          </button>
        )}
        <button type="button" className="prov-add" onClick={() => { setSel(''); setDraft({ ...BLANK }); }}><Plus size={14} />新建角色</button>
      </div>

      {r && (
        <div className="prov-detail pd" style={hueStyle(hueOf(r.id || 'new'))}>
          <div className="pd-head">
            <div className="pd-name">
              <RoleIcon role={r} size={16} />
              {ro ? r.name : <input className="pd-name-in" value={r.name} maxLength={ROLE_LIMITS.name} onChange={(e) => set({ name: e.target.value })} aria-label="角色名" />}
              {ro && <span className="pd-builtin">内置</span>}
            </div>
            {ro && <button type="button" className="btn ghost" onClick={() => copy(r)}><Copy size={13} />复制一份来改</button>}
          </div>

          {!ro && (
            <div className="pf">
              <div className="pf-label">图标</div>
              <div className="iconpick">
                {Object.entries(ROLE_ICONS).map(([k, Icon]) => (
                  <button type="button" key={k} className={k === r.icon ? 'on' : ''} onClick={() => set({ icon: k })} aria-label={k}><Icon size={14} /></button>
                ))}
              </div>
            </div>
          )}

          <div className="pf">
            <div className="pf-label">一句话简介</div>
            {ro ? <p className="pf-hint">{r.summary}</p> : <input className="pf-in" value={r.summary} maxLength={ROLE_LIMITS.summary} onChange={(e) => set({ summary: e.target.value })} placeholder="在新任务的角色栏里显示" />}
          </div>

          <div className="pf">
            <div className="pf-label">角色说明<span className="dim small">（附在系统提示词后面，只影响 agent 怎么做，不决定它能做什么）</span></div>
            <textarea className="pf-in pf-area" value={r.prompt} readOnly={ro} rows={6} maxLength={ROLE_LIMITS.prompt} onChange={(e) => set({ prompt: e.target.value })} placeholder="例如：Role: designer. Focus on…" />
          </div>

          <div className="role-limits">
            <div className="rl-head">
              <ShieldCheck size={14} />由策略引擎执行的限制<span className="grow" />
              {projects.length > 0 && r.edit !== 'none' && (
                <label className="rl-count-in"><span>按这个项目的文件数</span>
                  <select className="pf-in sm" value={countIn} onChange={(e) => setCountIn(e.target.value)} aria-label="数文件的项目">
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
              )}
            </div>
            <div className="pf">
              <div className="pf-label"><Pencil size={12} />修改文件</div>
              {ro ? <div className="ro-val">{EDIT_TEXT[r.edit]}</div> : (
                <div className="seg">
                  {(['auto', 'ask', 'none'] as EditMode[]).map((m) => (
                    <button type="button" key={m} className={r.edit === m ? 'on' : ''} onClick={() => set({ edit: m })}>{EDIT_TEXT[m]}</button>
                  ))}
                </div>
              )}
            </div>
            {r.edit !== 'none' && (
              <div className="pf two">
                <div>
                  <div className="pf-label">只能修改<span className="dim small">（留空表示不限）</span></div>
                  <Globs value={r.writable} onChange={(v) => set({ writable: v })} placeholder="例如 **/*.test.*" readOnly={ro} list="writable" counts={counts} empty="不限" />
                </div>
                <div>
                  <div className="pf-label">额外受保护<span className="dim small">（修改要审批）</span></div>
                  <Globs value={r.protect} onChange={(v) => set({ protect: v })} placeholder="例如 **/tests/**" readOnly={ro} list="protect" counts={counts} empty="没有额外的" />
                </div>
              </div>
            )}
            {ro ? (
              <div className="ro-list">
                <div className="ro-row"><SquareTerminal size={13} /><span>运行任意命令</span><b>{r.shell === 'ask' ? '可以，每次审批' : '一律拒绝，只能用项目检查'}</b></div>
                <div className="ro-row"><Globe size={13} /><span>网页工具</span><b>{r.web ? '可以用，每次调用都要审批' : '不能用'}</b></div>
                <div className="ro-row"><Lock size={13} /><span>提议记忆</span><b>{r.propose_memory ? '可以，提议先进收件箱' : '不能'}</b></div>
              </div>
            ) : (
              <div className="rl-switches">
                <label><Switch checked={r.shell === 'ask'} onChange={(v) => set({ shell: v ? 'ask' : 'deny' })} label="任意命令" /><SquareTerminal size={13} /><span>运行任意命令<span className="dim">{r.shell === 'ask' ? '（每次审批）' : '（一律拒绝，只能用项目检查）'}</span></span></label>
                <label><Switch checked={r.web} onChange={(v) => set({ web: v })} label="网页工具" /><Globe size={13} /><span>可以使用网页工具<span className="dim">（启动时仍可关掉，每次调用都要审批）</span></span></label>
                <label><Switch checked={r.propose_memory} onChange={(v) => set({ propose_memory: v })} label="提议记忆" /><Lock size={13} /><span>可以提议记忆<span className="dim">（提议先进收件箱）</span></span></label>
              </div>
            )}
            {/* effort, fast mode and ultracode (controls-spec §8.5): a built-in role shows its values; a custom one edits them */}
            {ro ? (() => {
              const rc = roleControls(r);
              return (
                <div className="ro-list">
                  <div className="ro-row"><SlidersHorizontal size={13} /><span>{t('roles.effort.default.label')}</span><b>{rc.default_effort ? tx(effortName(rc.default_effort)) : t('roles.effort.default.none')}</b></div>
                  <div className="ro-row"><Gauge size={13} /><span>{t('roles.effort.max.label')}</span><b>{rc.max_effort ? tx(effortName(rc.max_effort)) : t('roles.effort.max.none')}</b></div>
                  <div className="ro-row"><Zap size={13} /><span>{t('ctl.fast.label')}</span><b>{t(rc.fast ? 'roles.ro.yes' : 'roles.ro.no')}</b></div>
                  <div className="ro-row"><Waypoints size={13} /><span>{t('ctl.ultracode.chip')}</span><b>{t(rc.ultracode ? 'roles.ro.yes' : 'roles.ro.no')}{rc.ultracode && <span className="dim"> · {t('roles.agents.label', { n: rc.max_agents })}</span>}</b></div>
                </div>
              );
            })() : <RoleControlRows value={roleControls(r)} onChange={(v) => set(v)} factor={factor} />}
            {lacks.length > 0 && roleRuntime && (
              <p className="pf-hint attn-text" data-lacks="">
                {t('roles.runtime.lacks', { runtime: runtimeName(roleRuntime.id), controls: new Intl.ListFormat(locale, { type: 'conjunction' }).format(lacks.map((k) => t(k))) })}
              </p>
            )}
            <p className="pf-hint">任务只能比角色更严，不能更宽：例如角色只读时，启动任务也无法打开编辑。</p>
          </div>

          <div className="pf" data-field="runtime">
            <div className="pf-label"><Bot size={12} />{t('roles.runtime.label')}</div>
            {ro || !runtimes ? <div className="ro-val">{t('roles.runtime.inherit')}</div> : (
              <AgentField
                list={runtimes} value={choice} onChange={(c) => set({ runtime: c } as Partial<Role>)} label={t('roles.runtime.label')}
                inherit={{ label: t('roles.runtime.inherit') }} unfit={(s) => (r.edit === 'none' && s.fit.read_only ? t('roles.runtime.needs_full', { runtime: runtimeName(s.id) }) : null)}
              />
            )}
            {/* named before the role became read-only: its tasks would be refused, so it is said here, not only on the chip */}
            {!ro && roleRuntime && r.edit === 'none' && roleRuntime.fit.read_only && (
              <p className="pf-hint attn-text" data-unfit="">{t('roles.runtime.needs_full', { runtime: runtimeName(roleRuntime.id) })}</p>
            )}
          </div>

          <div className="pf two">
            <div>
              <div className="pf-label">默认模型服务</div>
              {ro ? <div className="ro-val">{provider?.name ?? '跟随新任务的选择'}</div> : (
                <select className="pf-in" value={r.provider ?? ''} onChange={(e) => set({ provider: e.target.value || null, model: null })}>
                  <option value="">跟随新任务的选择</option>
                  {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              )}
            </div>
            <div>
              <div className="pf-label">默认模型</div>
              {ro ? <div className="ro-val mono">{r.model ?? '服务的默认模型'}</div> : (
                <input className="pf-in mono" value={r.model ?? ''} placeholder="留空用服务的默认模型" onChange={(e) => set({ model: e.target.value.trim() || null })} spellCheck={false} />
              )}
            </div>
          </div>

          {!ro && (
            <div className="pd-foot">
              {current && (confirmDel
                ? <><button type="button" className="btn danger-ghost" onClick={remove}><Trash2 size={13} />确认删除</button><button type="button" className="btn ghost" onClick={() => setConfirmDel(false)}>取消</button></>
                : <button type="button" className="btn danger-ghost" onClick={() => setConfirmDel(true)}><Trash2 size={13} />删除角色</button>)}
              <span className="grow" />
              {draft && <button type="button" className="btn ghost" onClick={() => { setDraft(null); if (!current) setSel(roles[0]?.id ?? ''); }}>放弃修改</button>}
              <button type="button" className="btn primary" disabled={!dirty} onClick={save}>保存</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
