import { stepTargetOf } from './call';
import type { Decision, Step } from './state';

/** What a step row names after its label, by the call's class (src/call.ts `stepTargetOf`, which Node's tests load). */
export const stepTarget = (step: Step, worktree: string) => stepTargetOf(step.action, step.input, worktree);

export function decisionLabel(d: Decision | undefined): { text: string; tone: 'ok' | 'block' | 'attn' | 'info' | 'mute' } {
  if (!d) return { text: '直接执行', tone: 'mute' };
  if (d.state === 'pending') return { text: '等待审批', tone: 'attn' };
  if (d.state === 'cancelled') return { text: '已取消', tone: 'mute' };
  if (d.by === 'user') return d.state === 'allow' ? { text: '你已允许', tone: 'info' } : { text: '你已拒绝', tone: 'block' };
  // Pipeline stages: it would have asked you, but nobody is watching / its input read the web.
  if (d.by === 'unattended') return { text: '无人值守 · 自动拒绝', tone: 'block' };
  if (d.by === 'tainted') return { text: '含网页内容 · 自动拒绝', tone: 'block' };
  // The stage had already handed in its result: nothing more runs.
  if (d.by === 'sealed') return { text: '已交结果 · 拒绝', tone: 'block' };
  return d.state === 'allow' ? { text: '策略放行', tone: 'ok' } : { text: '策略拦截', tone: 'block' };
}

export function elapsed(ms: number) {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m${Math.round((ms % 60_000) / 1000)}s`;
}

export function ago(t: number) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 45) return '刚刚';
  if (s < 3600) return `${Math.round(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.round(s / 3600)} 小时前`;
  return `${Math.round(s / 86400)} 天前`;
}

export const clock = (t: number) => new Date(t).toLocaleTimeString('zh-CN', { hour12: false });
export const folderName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5', hint: '最强，适合复杂任务' },
  { id: 'claude-fable-5-2', label: 'Fable 5.2', hint: '' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', hint: '快且省' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', hint: '最快，适合简单任务' },
];
export const modelLabel = (id: string) => MODELS.find((m) => m.id === id)?.label ?? id;

// The diff parser lives in src/diff.ts (no imports, so the tests load it directly).
export { parseDiff, type DiffFile, type DiffLine } from './diff';
