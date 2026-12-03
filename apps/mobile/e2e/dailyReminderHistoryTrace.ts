type Stamp = { order: number; at: number };

type VisitRead = {
  owner: string;
  start: Stamp;
  settled?: Stamp;
};

export type DailyReminderHistoryTrace = {
  launchAt: number;
  visitOwner: string;
  historyOwner: { id: string; version: number };
  visit?: VisitRead;
  previousVisitStart?: Stamp;
  historyRead?: Stamp;
  historyFailure?: Stamp;
  retryRelease?: Stamp;
  send?: Stamp;
  sends: number;
  matchingSends: number;
};

/** Publish a fixed-size witness. A superseded read cannot settle the current card load. */
export function createDailyReminderHistoryTrace(
  owners: Pick<DailyReminderHistoryTrace, 'visitOwner' | 'historyOwner'>,
  launchAt: number,
  observe: (snapshot: DailyReminderHistoryTrace) => void,
  now = Date.now,
) {
  let snapshot: DailyReminderHistoryTrace = {
    ...owners,
    launchAt,
    sends: 0,
    matchingSends: 0,
  };
  let order = 0;
  // The wall clock is shared with XCTest's tap boundary. Order ties within
  // this app instance are resolved by the strictly increasing sequence.
  const stamp = (): Stamp => ({ at: now(), order: ++order });
  function publish(change: Partial<DailyReminderHistoryTrace>) {
    snapshot = { ...snapshot, ...change };
    observe(snapshot);
  }
  observe(snapshot);
  return {
    historyRead() {
      if (!snapshot.historyRead) publish({ historyRead: stamp() });
    },
    historyFailure() {
      if (!snapshot.historyFailure) publish({ historyFailure: stamp() });
    },
    retryRelease() {
      if (!snapshot.retryRelease) publish({ retryRelease: stamp() });
    },
    send(matched: boolean) {
      publish({
        send: snapshot.send ?? stamp(),
        sends: Math.min(2, snapshot.sends + 1),
        matchingSends: Math.min(2, snapshot.matchingSends + Number(matched)),
      });
    },
    beginVisit(owner: string) {
      if (owner !== snapshot.visitOwner) return undefined;
      const start = stamp();
      // The last two starts distinguish one post-banner read from a restart
      // without keeping an unbounded log or including another appointment.
      publish({
        visit: { owner, start },
        previousVisitStart: snapshot.visit?.start,
      });
      return () => {
        if (snapshot.visit?.start === start && !snapshot.visit.settled)
          publish({ visit: { owner, start, settled: stamp() } });
      };
    },
  };
}
