// Model service presets. Endpoints and model ids are taken from each vendor's own docs
// (checked 2026-12); model ids drift, so every preset can be edited and "获取模型列表" asks the
// service itself. Presets only fill the form: nothing is saved until the user presses 保存.
import type { Protocol, Provider, ProviderInfo, WireOpts } from './api';

export type Preset = {
  key: string;
  name: string;
  protocol: Protocol;
  base_url: string;
  auth: Provider['auth'];
  models: string[];
  fast_model?: string;
  local?: boolean;
  max_completion_tokens?: boolean;
  /** Shown under the form, e.g. "replace YOUR-RESOURCE". */
  note?: string;
  /** Capabilities and prices the vendor documents (controls-spec §8.6); a preset carries no unverified value. */
  wire?: WireOpts;
};

export const PRESETS: Preset[] = [
  // Anthropic Messages API, passed through unchanged.
  { key: 'deepseek', name: 'DeepSeek', protocol: 'anthropic', base_url: 'https://api.deepseek.com/anthropic', auth: 'x_api_key', models: ['deepseek-v4-pro', 'deepseek-flash'], fast_model: 'deepseek-flash', wire: { effort_levels: { '*': ['low', 'high', 'max'] } } },
  { key: 'kimi', name: 'Kimi', protocol: 'anthropic', base_url: 'https://api.moonshot.ai/anthropic', auth: 'bearer', models: ['kimi-k3', 'kimi-k3[1m]'], fast_model: 'kimi-k3' },
  { key: 'glm-cn', name: '智谱 GLM', protocol: 'anthropic', base_url: 'https://open.bigmodel.cn/api/anthropic', auth: 'bearer', models: ['glm-5.4', 'glm-5.3-flash'], fast_model: 'glm-5.3-flash', note: '个人、团队和标准 API key 互不通用。' },
  { key: 'glm-intl', name: 'Z.ai GLM', protocol: 'anthropic', base_url: 'https://api.z.ai/api/anthropic', auth: 'bearer', models: ['glm-5.4', 'glm-5.3-flash'], fast_model: 'glm-5.3-flash' },
  { key: 'qwen', name: '通义千问', protocol: 'anthropic', base_url: 'https://dashscope-intl.aliyuncs.com/apps/anthropic', auth: 'bearer', models: ['qwen3.7-max', 'qwen3.6-flash'], fast_model: 'qwen3.6-flash', note: '地址要和 key 的套餐对应：Coding Plan 用 https://coding-intl.dashscope.aliyuncs.com/apps/anthropic。' },
  { key: 'minimax', name: 'MiniMax', protocol: 'anthropic', base_url: 'https://api.minimax.io/anthropic', auth: 'bearer', models: ['MiniMax-M4', 'MiniMax-M4-Highspeed'], fast_model: 'MiniMax-M4-Highspeed' },
  { key: 'openrouter', name: 'OpenRouter', protocol: 'anthropic', base_url: 'https://openrouter.ai/api', auth: 'bearer', models: ['anthropic/claude-opus-5.5', 'anthropic/claude-sonnet-5'], fast_model: '~anthropic/claude-haiku-latest' },
  // OpenAI Chat Completions, translated by the gateway.
  { key: 'openai', name: 'OpenAI', protocol: 'openai', base_url: 'https://api.openai.com/v1', auth: 'bearer', models: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna'], fast_model: 'gpt-6-luna', max_completion_tokens: true },
  { key: 'gemini', name: 'Gemini', protocol: 'openai', base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', auth: 'bearer', models: ['gemini-3.8-flash'] },
  { key: 'azure', name: 'Azure OpenAI', protocol: 'openai', base_url: 'https://YOUR-RESOURCE.openai.azure.com/openai/v1', auth: 'x_api_key', models: [], max_completion_tokens: true, note: '把 YOUR-RESOURCE 换成你的资源名；模型名填部署名。' },
  { key: 'groq', name: 'Groq', protocol: 'openai', base_url: 'https://api.groq.com/openai/v1', auth: 'bearer', models: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile'], fast_model: 'llama-3.1-8b-instant' },
  { key: 'mistral', name: 'Mistral', protocol: 'openai', base_url: 'https://api.mistral.ai/v1', auth: 'bearer', models: ['mistral-large-latest'], fast_model: 'mistral-small-latest' },
  { key: 'xai', name: 'xAI Grok', protocol: 'openai', base_url: 'https://api.grok.com/v1', auth: 'bearer', models: ['grok-4.7'] },
  { key: 'siliconflow', name: '硅基流动', protocol: 'openai', base_url: 'https://api.siliconflow.cn/v1', auth: 'bearer', models: ['Pro/deepseek-ai/DeepSeek-R1'] },
  // On this machine.
  { key: 'ollama', name: 'Ollama', protocol: 'anthropic', base_url: 'http://localhost:11434', auth: 'x_api_key', models: ['qwen3-coder'], local: true },
  { key: 'lmstudio', name: 'LM Studio', protocol: 'openai', base_url: 'http://localhost:1234/v1', auth: 'bearer', models: [], local: true },
];

export const PRESET_GROUPS: { title: string; desc: string; keys: (p: Preset) => boolean }[] = [
  { title: 'Anthropic 格式', desc: '直连，请求原样转发', keys: (p) => p.protocol === 'anthropic' && !p.local },
  { title: 'OpenAI 格式', desc: '网关把请求翻译成 Chat Completions', keys: (p) => p.protocol === 'openai' && !p.local },
  { title: '本机', desc: '模型跑在这台电脑上，代码不出本机', keys: (p) => !!p.local },
];

export function fromPreset(p: Preset | null, protocol: Protocol = 'openai'): Provider {
  return {
    id: '',
    name: p?.name ?? '',
    protocol: p?.protocol ?? protocol,
    base_url: p?.base_url ?? '',
    auth: p?.auth ?? 'bearer',
    models: [...(p?.models ?? [])],
    fast_model: p?.fast_model ?? null,
    local: !!p?.local,
    max_completion_tokens: !!p?.max_completion_tokens,
    ...(p?.wire ? { wire: p.wire } : {}),
  };
}

export const PROTOCOL_LABEL: Record<Protocol, string> = { anthropic: 'Anthropic 格式', openai: 'OpenAI 格式' };

export function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

/** Where a provider's key goes, as the core compares it (`Provider::key_destination`): scheme,
 *  host, port and the local-network switch. An unparsable address compares as itself. */
export function keyDestination(p: Pick<Provider, 'base_url' | 'local'>): string {
  let where = p.base_url.trim();
  try {
    const u = new URL(where);
    where = `${u.protocol}//${u.hostname.toLowerCase()}:${u.port || (u.protocol === 'https:' ? '443' : '80')}`;
  } catch { /* compared as typed */ }
  return `${where} local=${p.local}`;
}

export function providerName(list: ProviderInfo[], id: string | undefined): string {
  return list.find((p) => p.id === (id ?? 'anthropic'))?.name ?? (id && id !== 'anthropic' ? id : 'Anthropic');
}
