// What the decision view lets you do with a run's patch, and why not when it does not. Apply is
// offered only for a patch the user could open in full: every file drawn, every file's rows held
// against the core's own counts, every flag ticked, the project folder still where the run
// started (or that accepted). 采用 in the compare view opens the lane's own decision, so the same
// rules hold there. A change of the repository's git config (a hook, a filter) since the run started
// is accepted on its own first: never folded into Apply. Pure, so the tests hold it; no runtime imports.

import type { Attempt, PatchFlag } from './api';
import type { PatchModel } from './diff';

export const flagKey = (f: PatchFlag) => `${f.path}\u0000${f.kind}`;

/** The paths Apply's `ack` carries: those whose every flag is ticked. The core refuses Apply
 *  while a flagged path is missing, so an unticked flag is never sent as confirmed. Every kind alike, step 6's
 *  change worth the user's look among them (anti-laziness-spec §2.3 `FlagKind::Evidence`). */
export function ackPaths(flags: readonly PatchFlag[], ticked: ReadonlySet<string>): string[] {
  const paths = [...new Set(flags.map((f) => f.path))];
  return paths.filter((p) => flags.every((f) => f.path !== p || ticked.has(flagKey(f))));
}

/** The acknowledgement the core asks for when the project folder is no longer at the run's base
 *  (runs.rs `head_ack`). */
export const headAck = (head: string) => `head:${head}`;

/** Why Apply cannot be pressed now (null: it can). In the order they are checked: a patch over the
 *  limit can never be applied, a view that does not add up cannot be trusted, and only then do
 *  loading, the moved project folder and the ticks matter. */
export type ApplyBlock =
  | { kind: 'too_large'; limitMb: number | null }
  | { kind: 'failed'; error: string }
  | { kind: 'loading' }
  | { kind: 'stale' }
  | { kind: 'mismatch'; paths: string[] }
  | { kind: 'unseen'; paths: string[]; loadable: boolean }
  | { kind: 'undrawn'; paths: string[] }
  | { kind: 'config'; files: string[] }
  | { kind: 'head'; head: string; base: string }
  | { kind: 'flags'; left: number };

export type GateInput = {
  /** The run's patch is over the core's limit (PatchInfo.too_large): it was never stored. */
  tooLarge: boolean;
  /** The limit the core named (its issue patch_too_large), in MB. */
  limitMb: number | null;
  /** Reading the patch failed. */
  error: string | null;
  /** The view's model of the patch (null while it loads). */
  model: PatchModel | null;
  /** The patch the view holds is not the run's patch any more. */
  stale: boolean;
  /** The core serves the files the first text does not hold (run_patch_file). */
  loadable: boolean;
  /** Files the view draws in parts (past their first ROWS_STEP rows, or a row folded for its length,
   *  src/diff.ts drawnInParts) that were never drawn whole: what is past the first rows, or at the
   *  end of the folded row, was never on screen, flagged or not. */
  undrawn: string[];
  /** The repository's git config, hooks or attributes changed since the run's tree was made and the
   *  user has not accepted that yet (PatchView.config): what changed, relative to the git dir. */
  config: string[] | null;
  /** The commit the project folder is at, when it is not the run's base. */
  moved: { head: string; base: string } | null;
  headAcked: boolean;
  flagsLeft: number;
};

export function applyBlock(g: GateInput): ApplyBlock | null {
  if (g.tooLarge) return { kind: 'too_large', limitMb: g.limitMb };
  if (g.error) return { kind: 'failed', error: g.error };
  if (!g.model) return { kind: 'loading' };
  if (g.stale) return { kind: 'stale' };
  const bad = [...g.model.mismatched, ...g.model.extra.map((f) => f.path)];
  if (bad.length || g.model.stray.length) return { kind: 'mismatch', paths: bad };
  if (g.model.unseen.length) return { kind: 'unseen', paths: g.model.unseen, loadable: g.loadable };
  if (g.undrawn.length) return { kind: 'undrawn', paths: g.undrawn };
  if (g.config) return { kind: 'config', files: g.config };
  if (g.moved && !g.headAcked) return { kind: 'head', ...g.moved };
  if (g.flagsLeft) return { kind: 'flags', left: g.flagsLeft };
  return null;
}

/** The action bar's sentence for a block, one sentence each. */
export function blockText(b: ApplyBlock): string {
  switch (b.kind) {
    case 'too_large': return b.limitMb ? `改动超过 ${b.limitMb} MB，内核没有保存补丁，不能应用；可以保留为分支` : '改动超过内核的上限，内核没有保存补丁，不能应用；可以保留为分支';
    case 'failed': return '补丁没能载入：重新载入之后才能应用';
    case 'loading': return '正在载入补丁…';
    case 'stale': return '改动有更新：重新载入看过之后再应用';
    case 'mismatch': return '有文件显示出来的行和内核记录的对不上：这份补丁不能在这里应用';
    case 'unseen': return b.loadable ? `还有 ${b.paths.length} 个文件的改动没有载入：载入看过之后才能应用` : `补丁只显示了一部分，剩下 ${b.paths.length} 个文件这里看不到：不能应用，可以保留为分支`;
    // Past a file's first rows, or a row folded for its length (W10): both are opened on purpose.
    case 'undrawn': return `还有 ${b.paths.length} 个文件没有全部展开：展开看过之后才能应用`;
    case 'config': return '仓库的 git 配置变了：在上面确认这个变化之后才能应用';
    case 'head': return '项目文件夹已经不在这次运行的起点上：确认之后才能应用';
    // Rows, not files: one file can carry two flags (a build file that also ends the process), and
    // each is ticked on its own (flagKey), as the list above counts them.
    case 'flags': return `先勾选需要你逐个确认的 ${b.left} 项`;
  }
}

/** A run's refusals as the core records them, apart: `denied` (the policy's own no, a stage that
 *  had already handed in, and your own 拒绝) and `auto` (would have asked you, refused because
 *  nobody was watching or the input read the web). Neither holds the other. */
export function refusals(attempts: readonly Pick<Attempt, 'denied' | 'auto_denied'>[]): { denied: number; auto: number; total: number } {
  const denied = attempts.reduce((n, a) => n + a.denied, 0);
  const auto = attempts.reduce((n, a) => n + a.auto_denied.length, 0);
  return { denied, auto, total: denied + auto };
}

/** The verdict card's line for them: both kinds named, never one as part of the other. */
export function refusalText(r: { denied: number; auto: number }): string {
  if (r.denied && r.auto) return `策略或你拒绝 ${r.denied} · 自动拒绝 ${r.auto}`;
  if (r.auto) return `自动拒绝 ${r.auto}`;
  if (r.denied) return `策略或你拒绝 ${r.denied}`;
  return '没有';
}
