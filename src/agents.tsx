// Shared look for projects, roles and memory: one hue per role / kind / project so the same
// thing reads the same everywhere (sidebar, home, task, inspector).
import {
  BookOpen, Bot, Bug, FlaskConical, Globe, Hammer, Handshake, Lightbulb, Link, Map as MapIcon, PenLine, Ruler, Scale, ScanEye,
  Shield, Sparkles, SquareTerminal, Telescope, TriangleAlert, UserRound, Wrench, type LucideIcon,
} from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Memory, MemoryKind, Project, Role } from './api';
import { ago } from './util';

export const ROLE_ICONS: Record<string, LucideIcon> = {
  hammer: Hammer, map: MapIcon, flask: FlaskConical, scan: ScanEye, telescope: Telescope, bot: Bot, shield: Shield,
  pen: PenLine, book: BookOpen, bug: Bug, sparkles: Sparkles, wrench: Wrench,
};
const ROLE_HUE: Record<string, number> = { implementer: 275, planner: 195, tester: 155, reviewer: 335, researcher: 230 };

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
export const hueOf = (id: string) => ROLE_HUE[id] ?? hash(id) % 360;
/** CSS custom property carrying an entity's hue; styles derive tints from it. */
export const hueStyle = (h: number) => ({ '--eh': h } as CSSProperties);

export function RoleIcon({ role, size = 14 }: { role: Pick<Role, 'id' | 'icon'> | undefined; size?: number }) {
  const Icon = (role && ROLE_ICONS[role.icon]) || Bot;
  return (
    <span className="role-ic" style={hueStyle(hueOf(role?.id ?? 'x'))} aria-hidden="true">
      <Icon size={size} />
    </span>
  );
}

export function ProjectGlyph({ project, size = 20 }: { project: Pick<Project, 'id' | 'name'> | undefined; size?: number }) {
  const ch = [...(project?.name.trim() || '?')][0].toUpperCase();
  // The initial is a micro label: never under 11px, and 12px when it is not a Latin letter.
  const fontSize = Math.max(ch.charCodeAt(0) > 0x24f ? 12 : 11, Math.round(size * 0.55));
  return (
    <span className="pglyph" style={{ ...hueStyle(hueOf(project?.id ?? '?')), width: size, height: size, fontSize }} aria-hidden="true">
      {ch}
    </span>
  );
}

type KindMeta = { label: string; icon: LucideIcon; hue: number; hint: string };
export const KIND: Record<MemoryKind, KindMeta> = {
  command: { label: '命令', icon: SquareTerminal, hue: 300, hint: '怎么构建、测试、运行' },
  convention: { label: '约定', icon: Ruler, hue: 190, hint: '代码风格、命名、目录约定' },
  decision: { label: '决策', icon: Scale, hue: 265, hint: '架构决定和当时的理由' },
  fact: { label: '事实', icon: Lightbulb, hue: 230, hint: '项目里值得知道的事' },
  pitfall: { label: '坑', icon: TriangleAlert, hue: 25, hint: '之前踩过、以后要避开的问题' },
  preference: { label: '偏好', icon: UserRound, hue: 335, hint: '你的个人习惯，对所有项目生效' },
  handoff: { label: '交接', icon: Handshake, hue: 160, hint: '任务结束时内核自动记录' },
};
export const USER_KINDS: MemoryKind[] = ['command', 'convention', 'decision', 'fact', 'pitfall', 'preference'];

export function KindChip({ kind }: { kind: MemoryKind }) {
  const k = KIND[kind];
  const Icon = k.icon;
  return (
    <span className="kind" style={hueStyle(k.hue)}>
      <Icon size={11} />
      {k.label}
    </span>
  );
}

export const FLAG: Record<string, { label: string; icon: LucideIcon; why: string }> = {
  after_web: { label: '读过网页后写下', icon: Globe, why: '网页内容可能含有提示词注入，这条可能是被诱导写下的' },
  command: { label: '含命令', icon: SquareTerminal, why: '以后的任务可能照着执行，确认命令本身是你想要的' },
  url: { label: '含链接', icon: Link, why: '确认链接指向你信任的地方' },
};

export function Flags({ flags }: { flags: string[] }) {
  if (!flags.length) return null;
  return (
    <span className="flags">
      {flags.map((f) => {
        const m = FLAG[f];
        if (!m) return null;
        const Icon = m.icon;
        return <span key={f} className="flag" title={m.why}><Icon size={11} />{m.label}</span>;
      })}
    </span>
  );
}

/** Who stands behind an entry. */
export function trustOf(m: Memory): { label: string; tone: 'ok' | 'info' | 'attn' | 'mute' } {
  if (m.status === 'pending') return { label: '待确认', tone: 'attn' };
  if (m.status === 'rejected') return { label: '已拒绝', tone: 'mute' };
  if (m.source.by === 'user') return { label: '你写的', tone: 'ok' };
  if (m.source.by === 'system') return { label: '内核记录', tone: 'info' };
  return { label: '已确认', tone: 'info' };
}

const DAY = 86_400_000;
/** Not re-confirmed for a month: may be out of date. */
export const stale = (m: Memory) => m.kind !== 'handoff' && m.status === 'active' && Date.now() - (m.verified_ms ?? m.created_ms) > 30 * DAY;
export const verifiedText = (m: Memory) => (m.verified_ms ? `${ago(m.verified_ms)}确认` : `${ago(m.created_ms)}写下`);

/** Active entries a task in this project may get (its own + personal), and how many a
 *  third-party remote service would not get. Mirrors Store::visible in the core. */
export function memoryFor(all: Memory[], projectId: string | undefined) {
  const visible = all.filter((m) => m.status === 'active' && (m.project === null || m.project === projectId));
  return { visible, notes: visible.filter((m) => m.kind !== 'handoff'), handoffs: visible.filter((m) => m.kind === 'handoff'), privateCount: visible.filter((m) => m.no_third_party).length };
}
