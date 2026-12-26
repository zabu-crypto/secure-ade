// What the session has running in the background, for the core (GP-05). A turn's `result` says
// only that the turn ended; a stage whose subagent or command still runs is not idle, and the
// core must not push it to hand in or end it as if it were. No imports: tests load it directly.

/** The part of an SDK message this reads. */
export type BackgroundSignal = {
  type?: string;
  subtype?: string;
  tasks?: readonly { ambient?: boolean }[];
};

/** Live background tasks after message `m`, given the count before it. The SDK's level signal
 *  (`system/background_tasks_changed`) carries the whole set each time it changes: the count is
 *  replaced, never added up, so a missed message cannot leave a stale count behind. Tasks marked
 *  `ambient` are not activity (watchers the CLI starts itself) and are not counted. Any other
 *  message leaves the count as it was. */
export function liveBackground(message: object, before: number): number {
  const m = message as BackgroundSignal;
  if (m.type !== 'system' || m.subtype !== 'background_tasks_changed') return before;
  return (m.tasks ?? []).filter((t) => !t.ambient).length;
}

/** What a pipeline stage's Claude Code gets on top of a task's environment (GP-05): the switch that
 *  takes background work out of the session. Probe B5 against Claude Code 2.1.353 (B5c the control,
 *  docs/policy-coverage-probe.md A6): Bash and Agent are offered without `run_in_background`; a Bash
 *  call that still sends it fails validation, an Agent call that does runs in the foreground. Monitor
 *  still runs in the background with the switch on: the core refuses it in a stage, with every other
 *  request for background work (lib.rs background_refusal). */
export const STAGE_ENV: Readonly<Record<string, string>> = { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' };
