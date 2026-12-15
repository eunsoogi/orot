import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { appDataReads as r } from '../../../conversationTools/appDataReads';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { dailyReadAt } from '../dailyReportReadPolicy';
import { dailyLinkSession } from '../dailyLinkSession';
import { consumeDailyPrompt, interactiveDailyMode } from '../dailyLinkConsent';
import type { DailyLinkName } from '../dailyLinkedSource';
import { linkCalls, prepareLinkedRows } from '../testSupport/dailyLinkedRows';

const linkedAt = '2035-01-01T04:00:00.000Z';
const receipt = (name: DailyLinkName) =>
  name === r.personalSource
    ? [r.conversation]
    : name === r.memorySource
      ? [r.generated]
      : [linkedAt, name === r.generated ? 'm' : 'o'];

test('a request can ask once and cannot recover prompt rights from storage', () => {
  const mode = interactiveDailyMode({ kind: 'generate' });
  expect(consumeDailyPrompt(JSON.parse(JSON.stringify(mode)))).toBe(false);
  expect(consumeDailyPrompt(mode)).toBe(true);
  expect(consumeDailyPrompt(mode)).toBe(false);
});

test.each(linkCalls)(
  '%s requires an independent live grant and cannot recover it',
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
      let allowed = true;
      let renewed = true;
      const ask = jest.fn(
        async (domain: DailyLinkName) => domain !== name || allowed,
      );
      const start = () =>
        dailyLinkSession(
          { database, ask },
          day,
          snapshot,
          [[0]],
          new Map([[0, row]]),
        );
      const call = (session: ReturnType<typeof start>, domain: DailyLinkName) =>
        session.lookup(
          domain,
          0,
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
        expect(session.definitions().map(x => x.name)).toContain(name);
        return session;
      };
      const denied = await ready();
      allowed = false;
      transaction.mockClear();
      expect(await call(denied, name)).toEqual([]);
      expect(transaction).not.toHaveBeenCalled();
      allowed = true;
      expect(await call(denied, name)).toBeUndefined();
      denied.close();
      const stale = await ready();
      renewed = false;
      transaction.mockClear();
      expect(await call(stale, name)).toBeUndefined();
      expect(transaction).not.toHaveBeenCalled();
      stale.close();
      renewed = true;
      const active = await ready();
      expect(await call(active, name)).toEqual(receipt(name));
      expect(await active.recheck()).toBe(true);
      current = false;
      expect(await active.recheck()).toBe(false);
      active.close();
      current = true;
      expect(active.definitions()).toEqual([]);
      expect(await active.recheck()).toBe(false);
      const restored = await ready();
      ask.mockClear();
      allowed = false;
      expect(await call(restored, name)).toEqual([]);
      expect(ask).toHaveBeenCalledWith(
        name,
        controller.signal,
        expect.objectContaining({ max: 6 }),
      );
      expect(restored.definitions()).toEqual([]);
      restored.close();
      allowed = true;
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

test('skipping or throwing inside access.ask keeps consulted false and suppresses further prompts', async () => {
  const calendar = createDailyReportCalendarWindow({
    localDate: '2035-01-01',
    timeZone: 'UTC',
    requestedAt: '2035-01-01T12:00:00Z',
  });
  if (calendar.status !== 'ready') throw new Error('Missing calendar');
  const db = openSqliteTestDatabase(':memory:');
  try {
    const { database } = db;
    await prepareLinkedRows(database);
    const day = calendar.context;
    const snapshot = await readDailyReportSnapshot(database, day, {});
    const row = dailyReadAt(snapshot, [[0]], day, 0);
    if (!row) throw new Error('Missing anchor');
    const controller = new AbortController();
    const declined = dailyLinkSession(
      { database, ask: async () => false },
      day,
      snapshot,
      [[0]],
      new Map([[0, row]]),
    );
    expect(
      await declined.lookup(
        r.memory,
        0,
        controller.signal,
        () => true,
        async () => true,
      ),
    ).toEqual([]);
    expect(declined.consulted()).toBe(false);
    expect(declined.definitions()).toEqual([]);
    declined.close();
    const failing = dailyLinkSession(
      {
        database,
        ask: async () => {
          throw new Error('injected ask failure');
        },
      },
      day,
      snapshot,
      [[0]],
      new Map([[0, row]]),
    );
    expect(
      await failing.lookup(
        r.memory,
        0,
        controller.signal,
        () => true,
        async () => true,
      ),
    ).toEqual([]);
    expect(failing.consulted()).toBe(false);
    expect(failing.definitions()).toEqual([]);
    failing.close();
  } finally {
    jest.restoreAllMocks();
    db.close();
  }
});
