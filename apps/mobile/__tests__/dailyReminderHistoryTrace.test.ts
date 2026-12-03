import {
  createDailyReminderHistoryTrace,
  type DailyReminderHistoryTrace,
} from '../e2e/dailyReminderHistoryTrace';

test.each(['before', 'after'] as const)(
  'a pre-banner Visit Questions read settling %s the restart cannot settle the new load',
  carriedSettlement => {
    let now = 10;
    const snapshots: DailyReminderHistoryTrace[] = [];
    const trace = createDailyReminderHistoryTrace(
      { visitOwner: 'visit', historyOwner: { id: 'history', version: 2 } },
      now,
      snapshot => snapshots.push(snapshot),
      () => now,
    );
    const current = () => snapshots.at(-1)!;

    const settleBefore = trace.beginVisit('visit')!;
    now = 11;
    settleBefore();
    const before = current();
    expect(before.visit).toMatchObject({
      start: { at: 10 },
      settled: { at: 11 },
    });
    now = 12;
    const settleCarried = trace.beginVisit('visit')!;

    const tappedAt = 20;
    now = tappedAt;
    trace.retryRelease();
    expect(current().visit).toMatchObject({ start: { at: 12 } });
    expect(current().visit?.settled).toBeUndefined();
    if (carriedSettlement === 'before') {
      settleCarried();
      expect(current().visit).toMatchObject({
        start: { at: 12 },
        settled: { at: tappedAt },
      });
    }
    now = 21;
    const settleRestarted = trace.beginVisit('visit')!;
    expect(trace.beginVisit('other-visit')).toBeUndefined();
    now = 22;
    if (carriedSettlement === 'after') settleCarried();
    expect(current().visit?.start.at).toBeGreaterThanOrEqual(tappedAt);
    expect(current().visit?.settled).toBeUndefined();
    expect(before.visit?.settled?.at).toBeLessThan(tappedAt);

    trace.historyRead();
    trace.send(true);
    expect(current().visit?.settled).toBeUndefined();
    settleRestarted();
    const after = current();
    expect(after.visit).toMatchObject({
      owner: 'visit',
      start: { at: 21 },
      settled: { at: 22 },
    });
    expect(after.retryRelease!.order).toBeLessThan(after.historyRead!.order);
    expect(after.historyRead!.order).toBeLessThan(after.send!.order);
    expect(after.send!.order).toBeLessThan(after.visit!.settled!.order);
    expect(after).toMatchObject({ sends: 1, matchingSends: 1 });
    expect(after.previousVisitStart?.at).toBeLessThan(tappedAt);
    now = 23;
    trace.beginVisit('other-visit');
    expect(current()).toBe(after);
    const settleSecondPostTapRead = trace.beginVisit('visit')!;
    now = 24;
    settleSecondPostTapRead();
    expect(current().previousVisitStart).toEqual(after.visit?.start);
    expect(current().previousVisitStart!.at).toBeGreaterThanOrEqual(tappedAt);
    trace.send(true);
    trace.send(true);
    expect(current()).toMatchObject({
      sends: 2,
      matchingSends: 2,
      send: after.send,
    });
  },
);
