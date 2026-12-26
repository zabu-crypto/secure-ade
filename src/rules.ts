// What a path rule matches in the project now (GP-11), in words, for the role and phase editors.
// A rule written in a form the core cannot read is refused when it is saved; one that reads well
// but matches no file of the project (a folder that is not there, a typo) may protect less than its
// writer thinks: each rule shows what it matches now, and a note at zero. The words say what was
// counted, and never that a rule protects nothing: the policy holds a rule for every path it
// matches, files made later and files git ignores included (R-4, A2-3). No runtime imports: Node's
// tests load this file directly.
import type { RuleMatch } from './api';

/** How long the editors wait after the last change to a rule before they ask the core again. */
export const RULE_COUNT_DELAY_MS = 300;

/** Which list a rule is in: what matching nothing means there differs. */
export type RuleList = 'protect' | 'writable';

export type RuleLine = { text: string; tone: 'ok' | 'warn' | 'bad' };

/** What the counts under the rules cover (runs.rs rule_matches), said once under each list. */
export const COUNTED =
  '数的是项目文件夹里现在的文件：git 跟踪的和没跟踪的逐个数，被 git 忽略的按文件夹数（整个被忽略的文件夹里有匹配的文件，就算一个）。';

/** Said under a rule, beside its count, when the core stopped walking a folder git ignores before it
 *  found a file the rule matches there (runs.rs IGNORED_SCAN_ENTRIES_MAX, IGNORED_SCAN_TIME_MAX): the
 *  count is what it found before it stopped. */
export const SCAN_CAPPED = '被 git 忽略的文件夹太大，没有数完';

/** What a rule that matches no counted file still does, said once under its list (a rule at zero
 *  says only that, short, so a typo stands out without a wall of the same words). */
export const ZERO_STILL: Record<RuleList, string> = {
  protect: '数到 0 的规则并没有失效：之后新建的匹配文件，和 git 忽略的文件夹里匹配的文件，写入时仍然受保护。',
  writable: '数到 0 的规则下，这个角色能写的只有之后新建的匹配文件，和 git 忽略的文件夹里匹配的文件。',
};

/** The line under one rule; null while the core has not answered. */
export function ruleCountLine(m: RuleMatch | undefined, list: RuleList): RuleLine | null {
  if (!m) return null;
  if (m.files === null || m.ignored === null) return { text: m.error ?? '这条规则用不了。', tone: 'bad' };
  const ignored = m.ignored ? `被 git 忽略的 ${m.ignored} 个文件或文件夹` : '';
  if (m.files > 0) return { text: `匹配 ${m.files} 个文件${ignored ? `，另有${ignored}` : ''}`, tone: 'ok' };
  if (m.ignored > 0) return { text: `只匹配${ignored}`, tone: 'ok' };
  return { text: list === 'protect' ? '现在没有数到匹配的文件' : '现在没有数到这条规则下能改的文件', tone: 'warn' };
}

/** The second line under a rule whose count the core could not finish (`scan_capped`); null otherwise. */
export function ruleCappedLine(m: RuleMatch | undefined): RuleLine | null {
  return m?.scan_capped ? { text: SCAN_CAPPED, tone: 'warn' } : null;
}

/** The note under a list once the core counted it: what was counted, and, when a rule of the list
 *  counted zero, what such a rule still does. */
export function countedNote(counts: ReadonlyMap<string, RuleMatch>, rules: readonly string[], list: RuleList): string {
  const zero = rules.some((g) => { const m = counts.get(g); return !!m && m.files === 0 && m.ignored === 0; });
  return zero ? `${COUNTED}${ZERO_STILL[list]}` : COUNTED;
}

/** Why no rule shows a count: the core did not count them (a busy repository, too many rules at once).
 *  The core's own sentence, after what is missing. */
export const countFailed = (error: string) => `没能数出这些规则匹配的文件：${error}`;
