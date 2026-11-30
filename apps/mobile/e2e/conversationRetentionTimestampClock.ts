/** Give the isolated retention app deterministic civil times, leaving native timers and storage intact. */
export function conversationRetentionTimestampClock(phase: unknown) {
  if (phase !== 'send' && phase !== 'restore') return undefined;

  const SystemDate = Date;
  // These original instants straddle local midnight in the Simulator's time zone.
  const submission = new SystemDate(2035, 0, 2, 23, 59).getTime();
  const completion = new SystemDate(2035, 0, 3, 0, 1).getTime();
  const day = 24 * 60 * 60 * 1000;
  let now = phase === 'restore' ? completion + day : submission;

  // The delivery/retention writers use new Date() and the transcript uses Date.now().
  // Explicit dates still go through the original constructor and platform formatter.
  globalThis.Date = new Proxy(SystemDate, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length ? args : [now], newTarget),
    apply: () => new SystemDate(now).toString(),
    get: (target, key, receiver) =>
      key === 'now' ? () => now : Reflect.get(target, key, receiver),
  });

  return {
    complete: () => {
      if (phase === 'send') now = completion;
    },
    ageSubmission: () => {
      if (phase === 'send') now = submission + day;
    },
  };
}
