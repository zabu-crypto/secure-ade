// GP-11: what each path rule matches in a project now, asked of the core (runs.rs rule_matches)
// after a short pause when the rules change, the line shown under a rule, and the note under the
// list that says what was counted, or why nothing was (R-4, W9).
import { FileCheck2, Info, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, type RuleMatch } from '../api';
import { countedNote, countFailed, RULE_COUNT_DELAY_MS, ruleCappedLine, ruleCountLine, type RuleList } from '../rules';

/** What each of `rules` matches in project `projectId` (by rule), or the core's sentence for why it
 *  did not count them. Empty without a project. */
export type RuleCounts = { counts: Map<string, RuleMatch>; error: string | null };
const NONE: RuleCounts = { counts: new Map(), error: null };

export function useRuleMatches(projectId: string | null | undefined, rules: string[]): RuleCounts {
  const key = rules.join('\n');
  const [got, setGot] = useState<RuleCounts>(NONE);
  useEffect(() => {
    const list = key ? key.split('\n') : [];
    if (!projectId || !list.length) {
      setGot(NONE);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      api.ruleMatches(projectId, list)
        .then((ms) => { if (live) setGot({ counts: new Map(ms.map((m) => [m.rule, m])), error: null }); })
        .catch((e) => { if (live) setGot({ counts: new Map(), error: String(e) }); });
    }, RULE_COUNT_DELAY_MS);
    return () => { live = false; clearTimeout(t); };
  }, [projectId, key]);
  return got;
}

/** The line under one rule: its count, or a note when it matches nothing or cannot be used; and
 *  beside it, when the core stopped walking a folder git ignores before it was done, that it did. */
export function RuleCount({ m, list }: { m: RuleMatch | undefined; list: RuleList }) {
  const line = ruleCountLine(m, list);
  if (!line) return null;
  const capped = ruleCappedLine(m);
  return (
    <>
      <span className={`rule-count ${line.tone}`}>
        {line.tone === 'ok' ? <FileCheck2 size={11} aria-hidden /> : <TriangleAlert size={11} aria-hidden />}
        <span>{line.text}</span>
      </span>
      {capped && <span className={`rule-count ${capped.tone} capped`}><TriangleAlert size={11} aria-hidden /><span>{capped.text}</span></span>}
    </>
  );
}

/** Under a list of rules: what the counts cover, and what a rule at zero still does, once they are
 *  here; why there are none, when the core did not count them. Nothing while it has not answered. */
export function RuleCountsNote({ c, rules, list }: { c: RuleCounts; rules: readonly string[]; list: RuleList }) {
  if (c.error) return <span className="rule-count bad rc-note"><TriangleAlert size={11} aria-hidden /><span>{countFailed(c.error)}</span></span>;
  if (!c.counts.size) return null;
  return <span className="rule-count rc-note"><Info size={11} aria-hidden /><span>{countedNote(c.counts, rules, list)}</span></span>;
}
