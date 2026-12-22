import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { appDataReads as r } from '../../../conversationTools/appDataReads';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { dailyReadAt } from '../dailyReportReadPolicy';
import { fingerprint } from '../evidenceUtils';
import { dailyLinkSession } from '../dailyLinkSession';
import { consumeDailyPrompt, interactiveDailyMode } from '../dailyLinkConsent';
import { readDailyLink, type DailyLinkName } from '../dailyLinkedSource';
import {
  writeAgentMemoryWithdrawal,
  writeExactAgentMemoryDeletion,
} from '../../../storage/agentMemoryDeletionMarkers';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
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

test('a request can ask once and cannot recover prompt rights from storage', () => {
  const mode = interactiveDailyMode({ kind: 'generate' });
  expect(consumeDailyPrompt(JSON.parse(JSON.stringify(mode)))).toBe(false);
  expect(consumeDailyPrompt(mode)).toBe(true);
  expect(consumeDailyPrompt(mode)).toBe(false);
});

test.each([
  ['whose source was removed', writeAgentMemoryWithdrawal],
  ['that the person deleted', writeExactAgentMemoryDeletion],
])('a daily report links no memory %s', async (_name, stopUse) => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    const { memory } = await prepareLinkedRows(database);
    const calendar = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: '2035-01-01T12:00:00Z',
    });
    if (calendar.status !== 'ready') throw new Error('No synthetic day.');
    const link = () =>
      readDailyLink(
        database,
        r.memory,
        calendar.context,
        {
          kind: 'health_observation',
          localId: reportObservation.id,
          revision: fingerprint(reportObservation),
        },
        () => true,
      );
    expect(await link()).toMatchObject({ id: memory.id });
    await stopUse(database, memory.id);
    expect(await link()).toBeUndefined();
  } finally {
    close();
  }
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
      const denied = await ready();
      allowed = false;
      transaction.mockClear();
      expect(await call(denied, name)).toEqual({
        items: [],
        reason: 'link_consent_declined',
      });
      expect(transaction).not.toHaveBeenCalled();
      allowed = true;
      expect(await call(denied, name)).toEqual({
        items: [],
        reason: 'no_matching_records_in_daily_report_window',
      });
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
      expect(active.isEligible(name)).toBe(false);
      expect(await active.recheck()).toBe(false);
      const restored = await ready();
      ask.mockClear();
      allowed = false;
      expect(await call(restored, name)).toEqual({
        items: [],
        reason: 'link_consent_declined',
      });
      expect(ask).toHaveBeenCalledWith(
        name,
        controller.signal,
        expect.objectContaining({ max: 6 }),
      );
      expect(restored.isEligible(name)).toBe(false);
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
        { query: 'linked' },
        controller.signal,
        () => true,
        async () => true,
      ),
    ).toEqual({ items: [], reason: 'link_consent_declined' });
    expect(declined.consulted()).toBe(false);
    expect(declined.isEligible(r.generated)).toBe(false);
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
        { query: 'linked' },
        controller.signal,
        () => true,
        async () => true,
      ),
    ).toEqual({
      items: [],
      reason: 'no_matching_records_in_daily_report_window',
    });
    expect(failing.consulted()).toBe(false);
    expect(failing.isEligible(r.generated)).toBe(false);
    failing.close();
  } finally {
    jest.restoreAllMocks();
    db.close();
  }
});
