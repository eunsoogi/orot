import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { appDataReads as r } from '../../../conversationTools/appDataReads';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { dailyReadAt } from '../dailyReportReadPolicy';
import { dailyLinkSession } from '../dailyLinkSession';
import type { DailyLinkName } from '../dailyLinkedSource';
import { linkCalls, prepareLinkedRows } from '../testSupport/dailyLinkedRows';

const linkedAt = '2035-01-01T04:00:00.000Z';
const receipt = (name: DailyLinkName, evidenceId = 'e1') =>
  name === r.personalSource
    ? { items: [{ evidenceId, index: 0, verifiedParent: r.conversation }] }
    : name === r.memorySource
      ? { items: [{ evidenceId, index: 0, verifiedParent: r.generated }] }
      : name === r.generated || name === r.conversation
        ? {
            items: [
              {
                evidenceId,
                index: 0,
                linkedAt,
                via: name === r.generated ? 'm' : 'o',
              },
            ],
          }
        : { items: [{ index: 0, linkedAt, via: 'o' }] };

test.each(linkCalls)(
  '%s runs once per domain without per-report prompts and fails closed on stale sources',
  async name => {
    const calendar = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: '2035-01-01T12:00:00Z',
    });
    if (calendar.status !== 'ready') throw new Error('Missing calendar');
    const db = openSqliteTestDatabase(':memory:');
    try {
      const { database } = db;
      const { memories, memory } = await prepareLinkedRows(database);
      const day = calendar.context;
      const snapshot = await readDailyReportSnapshot(database, day, {});
      const row = dailyReadAt(snapshot, [[0]], day, 0);
      if (!row) throw new Error('Missing anchor');
      const transaction = jest.spyOn(database, 'transaction');
      const controller = new AbortController();
      let current = true;
      let renewed = true;
      const start = () =>
        dailyLinkSession(
          { database },
          day,
          snapshot,
          [[0]],
          new Map([[0, row]]),
          undefined,
          () => current && !controller.signal.aborted,
        );
      const call = (
        session: ReturnType<typeof start>,
        domain: DailyLinkName,
        evidenceId = 'e1',
      ) =>
        session.lookup(
          domain,
          domain === r.personalSource || domain === r.memorySource
            ? { evidenceId }
            : { query: 'linked' },
          controller.signal,
          () => current,
          async () => renewed,
        );
      const ready = async () => {
        const session = start();
        if (name === r.generated || name === r.memorySource)
          expect(await call(session, r.memory)).toEqual(receipt(r.memory));
        if (name === r.memorySource)
          expect(await call(session, r.generated)).toEqual(
            receipt(r.generated),
          );
        if (name === r.personalSource)
          expect(await call(session, r.conversation)).toEqual(
            receipt(r.conversation),
          );
        expect(session.isEligible(name)).toBe(true);
        return session;
      };
      const stale = await ready();
      renewed = false;
      transaction.mockClear();
      expect(await call(stale, name)).toBeUndefined();
      expect(transaction).not.toHaveBeenCalled();
      stale.close();
      renewed = true;
      const active = await ready();
      expect(await call(active, name)).toEqual(receipt(name));
      expect(active.isEligible(name)).toBe(false);
      expect(await call(active, name)).toEqual({
        items: [],
        reason: 'no_matching_records_in_daily_report_window',
      });
      expect(await active.recheck()).toBe(true);
      current = false;
      expect(await active.recheck()).toBe(false);
      active.close();
      current = true;
      expect(active.isEligible(name)).toBe(false);
      expect(await active.recheck()).toBe(false);
      const refreshed = await ready();
      expect(await call(refreshed, name)).toEqual(receipt(name));
      if (name === r.memory || name === r.memorySource) {
        await memories.tombstone(memory.id);
      } else controller.abort();
      expect(await refreshed.recheck()).toBe(false);
      refreshed.close();
    } finally {
      jest.restoreAllMocks();
      db.close();
    }
  },
);
