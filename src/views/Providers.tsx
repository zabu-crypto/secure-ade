// Model services: Anthropic (built in) plus any number of third-party services, in Anthropic
// format (passed through) or OpenAI format (translated by the gateway). Keys go straight into
// the core's DPAPI store; the UI never reads one back.
import { ArrowLeftRight, Check, CloudDownload, HardDrive, KeyRound, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { api, type Provider, type ProviderInfo } from '../api';
import { Badge, composing, Switch } from '../ui';
import { fromPreset, hostOf, keyDestination, PRESET_GROUPS, PRESETS, PROTOCOL_LABEL, type Preset } from '../providers';
import { useI18n } from '../i18n/react';
import { WireFold } from './Controls';
import { ReliabilitySection, type RelTarget } from './EvidenceRules';

type Mode = { kind: 'view'; id: string } | { kind: 'gallery' } | { kind: 'new'; preset: Preset | null };

function stripInfo(p: ProviderInfo): Provider {
  const { has_key: _k, ready: _r, ...rest } = p;
  return rest;
}

/** `project`: the project the settings were opened in (the reliability folds' 这个项目); `rel`: a model's fold to open
 *  (docs/anti-laziness-spec.md §5.4, from the model popover's line). */
export function ProvidersPane({ providers, project, rel, onChanged, onError }: {
  providers: ProviderInfo[]; project: string | null; rel?: RelTarget | null; onChanged: () => void; onError: (m: string) => void;
}) {
  const [mode, setMode] = useState<Mode>({ kind: 'view', id: rel?.provider ?? providers[0]?.id ?? 'anthropic' });
  const reliability = (p: ProviderInfo) => <ReliabilitySection provider={p.id} models={p.models} project={project} focus={rel} onError={onError} />;
  const current = mode.kind === 'view' ? providers.find((p) => p.id === mode.id) ?? providers[0] : undefined;

  return (
    <div className="prov">
      <div className="prov-list">
        {providers.map((p) => (
          <button type="button" key={p.id} className={`prov-item ${current?.id === p.id ? 'on' : ''}`} onClick={() => setMode({ kind: 'view', id: p.id })}>
            <span className={`pdot ${p.ready ? 'ok' : 'attn'}`} />
            <span className="pi-text">
              <span className="pi-name">{p.name}</span>
              <span className="pi-sub">{p.local ? '本机' : p.protocol === 'openai' ? 'OpenAI 格式' : 'Anthropic 格式'}</span>
            </span>
          </button>
        ))}
        <button type="button" className={`prov-add ${mode.kind !== 'view' ? 'on' : ''}`} onClick={() => setMode({ kind: 'gallery' })}><Plus size={14} />添加服务</button>
      </div>
      <div className="prov-detail">
        {mode.kind === 'gallery' && <Gallery onPick={(preset) => setMode({ kind: 'new', preset })} />}
        {mode.kind === 'new' && (
          <Editor
            key={`new-${mode.preset?.key ?? 'custom'}`}
            initial={fromPreset(mode.preset)} info={null} note={mode.preset?.note}
            onSaved={(id) => { setMode({ kind: 'view', id }); onChanged(); }}
            onCancel={() => setMode({ kind: 'gallery' })}
            onError={onError}
          />
        )}
        {mode.kind === 'view' && current && (
          current.id === 'anthropic'
            ? <Builtin info={current} onChanged={onChanged} onError={onError} reliability={reliability(current)} />
            : <Editor key={current.id} initial={stripInfo(current)} info={current} onSaved={() => onChanged()} onDeleted={() => { setMode({ kind: 'view', id: 'anthropic' }); onChanged(); }} onError={onError} reliability={reliability(current)} />
        )}
      </div>
    </div>
  );
}

function Gallery({ onPick }: { onPick: (p: Preset | null) => void }) {
  return (
    <div className="gallery">
      {PRESET_GROUPS.map((g) => (
        <section key={g.title}>
          <div className="gal-head"><b>{g.title}</b><span>{g.desc}</span></div>
          <div className="gal-grid">
            {PRESETS.filter(g.keys).map((p) => (
              <button type="button" key={p.key} className="gal-tile" onClick={() => onPick(p)}>
                <span className="gt-name">{p.name}</span>
                <span className="gt-host">{hostOf(p.base_url)}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      <button type="button" className="gal-custom" onClick={() => onPick(null)}><Plus size={14} />自定义服务<span>任意 Anthropic 或 OpenAI 兼容的地址</span></button>
    </div>
  );
}

function Head({ name, info, protocol, local }: { name: ReactNode; info: ProviderInfo | null; protocol: Provider['protocol']; local: boolean }) {
  return (
    <div className="pd-head">
      <div className="pd-name">{name}</div>
      <div className="pd-tags">
        <Badge tone={protocol === 'openai' ? 'info' : 'mute'}>{protocol === 'openai' ? <><ArrowLeftRight size={11} />{PROTOCOL_LABEL.openai} · 网关翻译</> : PROTOCOL_LABEL.anthropic}</Badge>
        {local && <Badge tone="mute"><HardDrive size={11} />本机</Badge>}
        {info && (info.ready ? <Badge tone="ok"><Check size={11} />可用</Badge> : <Badge tone="attn">需要 key</Badge>)}
      </div>
    </div>
  );
}

function KeyField({ info, value, onChange, onClear, local }: { info: ProviderInfo | null; value: string; onChange: (v: string) => void; onClear?: () => void; local: boolean }) {
  return (
    <div className="pf">
      <label className="pf-label"><KeyRound size={13} />API key</label>
      <div className="keyrow">
        <input
          type="password" autoComplete="off" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)}
          placeholder={info?.has_key ? '已加密保存。输入新的 key 以替换' : local ? '本机服务通常不需要，可留空' : '粘贴 key'}
        />
        {info?.has_key && onClear && <button type="button" className="btn danger-ghost sm" onClick={onClear}><Trash2 size={13} />删除 key</button>}
      </div>
    </div>
  );
}

function ModelList({ models, onChange, providerId, ready, onError, readOnly }: {
  models: string[]; onChange?: (m: string[]) => void; providerId: string | null; ready: boolean; onError: (m: string) => void; readOnly?: boolean;
}) {
  const [draft, setDraft] = useState('');
  const [found, setFound] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const add = (ids: string[]) => onChange?.([...new Set([...models, ...ids.map((s) => s.trim()).filter(Boolean)])]);
  const fetchModels = () => {
    if (!providerId) return;
    setBusy(true);
    api.providerModels(providerId).then(setFound).catch((e) => onError(String(e))).finally(() => setBusy(false));
  };
  const extra = (found ?? []).filter((m) => !models.includes(m));
  return (
    <div className="pf">
      <div className="pf-label row">
        <span><Sparkles size={13} />模型</span>
        <span className="grow" />
        <button type="button" className="btn ghost sm" disabled={!providerId || !ready || busy} onClick={fetchModels} title={!providerId ? '保存后可获取' : !ready ? '先保存 key' : '向服务查询可用模型'}>
          {busy ? <span className="spin" /> : <CloudDownload size={13} />}获取模型列表
        </button>
      </div>
      <div className="hosted">
        {models.map((m) => (
          <span key={m} className="hostchip">
            {m}
            {!readOnly && <button type="button" aria-label={`移除 ${m}`} onClick={() => onChange?.(models.filter((x) => x !== m))}><X size={11} /></button>}
          </span>
        ))}
        {!readOnly && (
          <input
            value={draft} spellCheck={false} placeholder={models.length ? '添加模型名' : '输入模型名后回车'}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (composing(e)) return; if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(draft.split(/[\s,，]+/)); setDraft(''); } }}
            onBlur={() => { if (draft.trim()) { add(draft.split(/[\s,，]+/)); setDraft(''); } }}
          />
        )}
      </div>
      {found && (
        <div className="found">
          <div className="found-head">{found.length ? `服务返回 ${found.length} 个模型${readOnly ? '' : '，点一下加入'}` : '服务没有返回模型'}{found.length > 0 && !readOnly && extra.length > 0 && <button type="button" className="linkbtn" onClick={() => add(extra)}>全部加入</button>}</div>
          <div className="found-list">
            {found.map((m) => (
              <button type="button" key={m} className={`fchip ${models.includes(m) ? 'in' : ''}`} disabled={readOnly || models.includes(m)} onClick={() => add([m])}>{models.includes(m) && <Check size={11} />}{m}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Builtin({ info, onChanged, onError, reliability }: { info: ProviderInfo; onChanged: () => void; onError: (m: string) => void; reliability: ReactNode }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const save = () => {
    if (!key.trim()) return;
    setBusy(true);
    api.setProviderKey(info.id, key.trim()).then(() => { setKey(''); onChanged(); }).catch((e) => onError(String(e))).finally(() => setBusy(false));
  };
  return (
    <div className="pd">
      <Head name={<>Anthropic<span className="pd-builtin">内置</span></>} info={info} protocol="anthropic" local={false} />
      <p className="set-desc">直连 api.anthropic.com。只接受普通 API key（sk-ant-…），管理员 key 会被拒绝。</p>
      <KeyField info={info} value={key} onChange={setKey} local={false} onClear={() => api.clearProviderKey(info.id).then(onChanged).catch((e) => onError(String(e)))} />
      <ModelList models={info.models} providerId={info.id} ready={info.ready} onError={onError} readOnly />
      {reliability}
      <div className="pd-foot"><span className="grow" /><button type="button" className="btn primary" disabled={busy || !key.trim()} onClick={save}>保存 key</button></div>
    </div>
  );
}

function Editor({ initial, info, note, onSaved, onDeleted, onCancel, onError, reliability }: {
  initial: Provider; info: ProviderInfo | null; note?: string; onSaved: (id: string) => void; onDeleted?: () => void; onCancel?: () => void; onError: (m: string) => void;
  /** A saved service's models' reliability (docs/anti-laziness-spec.md §5.4); a new one has none. */
  reliability?: ReactNode;
}) {
  const { err } = useI18n();
  const [p, setP] = useState<Provider>(initial);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  // 「能力与价格」 (controls-spec §8.6): closed until opened; what is in it is saved with the service
  const [wireOpen, setWireOpen] = useState(false);
  // Re-sync after a save (the parent reloads the list); keyed by content, not object identity.
  const initJson = JSON.stringify(initial);
  useEffect(() => setP(JSON.parse(initJson) as Provider), [initJson]);
  const set = <K extends keyof Provider>(k: K, v: Provider[K]) => setP((x) => ({ ...x, [k]: v }));
  const dirty = JSON.stringify(p) !== initJson || key.trim() !== '';
  const httpRemote = p.base_url.startsWith('http://') && !p.local;
  // The core deletes a stored key when the provider is saved with another destination; say so
  // before the save. A hint only: the core decides.
  const keyDropped = !!info?.has_key && !key.trim() && keyDestination(initial) !== keyDestination(p);

  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.saveProvider({ ...p, fast_model: p.fast_model || null });
      if (key.trim()) await api.setProviderKey(saved.id, key.trim());
      setKey('');
      onSaved(saved.id);
    } catch (e) {
      // provider.wire_invalid {field} from a step-5 core is a code, read from the catalog
      onError(err(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pd">
      <Head name={<input className="pd-name-in" value={p.name} placeholder="服务名称" onChange={(e) => set('name', e.target.value)} />} info={info} protocol={p.protocol} local={p.local} />
      <div className="pf">
        <label className="pf-label">接口格式</label>
        <div className="segmented two">
          <button type="button" className={p.protocol === 'anthropic' ? 'on' : ''} onClick={() => set('protocol', 'anthropic')}>Anthropic Messages</button>
          <button type="button" className={p.protocol === 'openai' ? 'on' : ''} onClick={() => set('protocol', 'openai')}>OpenAI Chat Completions</button>
        </div>
        <p className="pf-hint">{p.protocol === 'openai'
          ? '网关在本机把 Claude Code 的请求翻译成 Chat Completions（含流式与工具调用），再把回复翻译回来。'
          : '请求原样转发到这个地址，只替换 key。'}</p>
      </div>
      <div className="pf">
        <label className="pf-label">地址（Base URL）</label>
        <input className="pf-in mono" value={p.base_url} spellCheck={false} placeholder={p.protocol === 'openai' ? 'https://example.com/v1' : 'https://example.com/anthropic'} onChange={(e) => set('base_url', e.target.value)} />
        <p className={`pf-hint ${httpRemote ? 'warn' : ''}`}>{httpRemote
          ? '远程服务必须用 https。模型跑在本机或内网时，打开下面的“本机服务”。'
          : p.protocol === 'openai' ? '会请求 {地址}/chat/completions 和 {地址}/models。' : '会请求 {地址}/v1/messages。'}</p>
      </div>
      <div className="pf two">
        <div>
          <label className="pf-label">认证方式</label>
          <div className="seg sm">
            <button type="button" className={p.auth === 'bearer' ? 'on' : ''} onClick={() => set('auth', 'bearer')}>Bearer</button>
            <button type="button" className={p.auth === 'x_api_key' ? 'on' : ''} onClick={() => set('auth', 'x_api_key')}>{p.protocol === 'openai' ? 'api-key（Azure）' : 'x-api-key'}</button>
          </div>
        </div>
        <div className="pf-switch">
          <Switch checked={p.local} onChange={(v) => set('local', v)} label="本机服务" />
          <span><b>本机服务</b><br /><span className="dim">允许 http 和内网地址</span></span>
        </div>
      </div>
      {keyDropped && <p className="pf-note warn" role="note">地址的主机、端口、协议或“本机服务”改了。已存的 key 只发给原来的地址，保存后会被删除；要继续用，请在下面重新填写 key。</p>}
      <KeyField info={info} value={key} onChange={setKey} local={p.local} onClear={info ? () => api.clearProviderKey(info.id).then(() => onSaved(info.id)).catch((e) => onError(String(e))) : undefined} />
      <ModelList models={p.models} onChange={(m) => set('models', m)} providerId={info?.id ?? null} ready={!!info?.ready} onError={onError} />
      <div className="pf two">
        <div>
          <label className="pf-label">快速模型</label>
          <select className="pf-in" value={p.fast_model ?? ''} onChange={(e) => set('fast_model', e.target.value || null)}>
            <option value="">和主模型相同</option>
            {[...new Set([...p.models, ...(p.fast_model ? [p.fast_model] : [])])].map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <p className="pf-hint">Claude Code 的后台小任务（起标题、压缩上下文）用它。</p>
        </div>
        {p.protocol === 'openai' && (
          <div className="pf-switch">
            <Switch checked={p.max_completion_tokens} onChange={(v) => set('max_completion_tokens', v)} label="max_completion_tokens" />
            <span><b>max_completion_tokens</b><br /><span className="dim">OpenAI 新模型和 Azure 需要</span></span>
          </div>
        )}
      </div>
      <div className="pf">
        <WireFold key={info?.id ?? 'new'} protocol={p.protocol} wire={p.wire} onChange={(w) => set('wire', w)} open={wireOpen} onToggle={() => setWireOpen((v) => !v)} />
      </div>
      {reliability}
      {note && <p className="pf-note">{note}</p>}
      <div className="pd-foot">
        {onDeleted && info && (confirmDel
          ? <><span className="dim sm">删除服务和它的 key？</span><button type="button" className="btn danger-ghost sm" onClick={() => api.deleteProvider(info.id).then(onDeleted).catch((e) => onError(String(e)))}>删除</button><button type="button" className="btn ghost sm" onClick={() => setConfirmDel(false)}>取消</button></>
          : <button type="button" className="btn danger-ghost sm" onClick={() => setConfirmDel(true)}><Trash2 size={13} />删除服务</button>)}
        {onCancel && <button type="button" className="btn ghost sm" onClick={onCancel}>返回</button>}
        <span className="grow" />
        <button type="button" className="btn primary" disabled={busy || !dirty || !p.name.trim() || !p.base_url.trim()} onClick={save}>{busy ? <span className="spin" /> : null}{info ? '保存' : '添加'}</button>
      </div>
    </div>
  );
}
