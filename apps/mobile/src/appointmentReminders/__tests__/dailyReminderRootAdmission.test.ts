import { waitFor } from '@testing-library/react-native';
import { createDailyReminderConversation } from '../dailyReminderConversation';
import {
  createDailyReminderDestination,
  type SavedDailyReminderEntry,
} from '../dailyReminderDestination';
import { parseDailyReminderEntry } from '../dailyReminderDelivery';
import { mountDailyReminderConversationPrompt } from '../dailyReminderPromptRendezvous';
import { setup } from '../../ragConversation/testSupport/continuousSessionFixture';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { createConversationSessions } from '../../ragConversation/conversationSessions';

test('a denied root commit cannot burn the live reminder prompt before the original owner can enter', async () => {
  const fixture = await setup();
  const original = { id: 'synthetic-reminder', version: 0 };
  await fixture.storage.createSession(
    original.id,
    await fixture.storage.currentGeneration(),
  );
  const retention = fixture.options.retention;
  const sessions = createConversationSessions({
    retention,
    restoreSession: async () => [],
  });
  const sender = jest.fn().mockResolvedValue({ status: 'no_evidence' });
  const controller = createNavigationController<AppNavigationRoute>('root');
  const root = controller.getSnapshot().currentRoute;
  const route = controller.push('health-records')!;
  controller.registerLeaveGuard(route.key, async () => true);
  const detach = mountDailyReminderConversationPrompt(
    sessions,
    root.key,
    () => controller.getSnapshot().currentRoute.key === root.key,
    () => sender,
  );
  try {
    const active = await sessions.attachExisting(
      original.id,
      original.version,
      '2026-12-01T00:00:00.000Z',
    );
    expect(retention.activeLease(active)).toMatchObject({
      id: original.id,
      version: original.version,
    });

    await fixture.database.execute(
      'CREATE TABLE synthetic_reminder_intent (value TEXT NOT NULL)',
    );
    await fixture.database.execute(
      'CREATE TABLE synthetic_reminder_receipt (timestamp TEXT PRIMARY KEY)',
    );
    const read = async (): Promise<SavedDailyReminderEntry | null> => {
      const raw = await fixture.database.execute(
        'SELECT value FROM synthetic_reminder_intent',
      );
      const value = raw.rows[0]?.value;
      return typeof value === 'string' ? JSON.parse(value) : null;
    };
    const write = async (next: SavedDailyReminderEntry) => {
      await fixture.database.transaction(async tx => {
        await tx.execute('DELETE FROM synthetic_reminder_intent');
        await tx.execute('INSERT INTO synthetic_reminder_intent VALUES (?)', [
          JSON.stringify(next),
        ]);
      });
    };
    const receipt = () =>
      fixture.database.execute(
        'SELECT timestamp FROM synthetic_reminder_receipt',
      );
    const claimPrompt = jest.fn(async (timestamp: string) => {
      const result = await fixture.database.execute(
        'INSERT OR IGNORE INTO synthetic_reminder_receipt VALUES (?)',
        [timestamp],
      );
      return result.rowsAffected === 1;
    });
    const openRoot = jest
      .fn((key: string) => controller.commitApprovedRoot(key))
      .mockReturnValueOnce(false);
    const destination = () =>
      createDailyReminderDestination({
        read,
        write,
        open: createDailyReminderConversation({
          controller,
          sessions,
          openRoot,
          confirm: () => controller.requestTabSwitchDecision(),
          retention,
          promptAllowed: () => true,
          capturePromptRoot: () => () =>
            controller.getSnapshot().currentRoute.key === root.key,
          claimPrompt,
        }),
        consumeOnOpened: true,
      });
    const inbox = destination();
    const tap = parseDailyReminderEntry({
      kind: 'daily_report',
      deliveryTimestamp: String((Date.now() - 5) / 1000),
    })!;
    expect(await inbox.accept(tap)).toBe('busy');
    expect(sender).not.toHaveBeenCalled();
    expect(await read()).toMatchObject({ active: true });
    expect((await receipt()).rows).toEqual([]);
    expect(await inbox.accept(tap)).toBe('opened');
    expect(await read()).toMatchObject({
      active: false,
      entry: { conversationOwner: original },
    });
    expect((await receipt()).rows).toEqual([{ timestamp: tap.deliveredAt }]);
    await waitFor(() => expect(sender).toHaveBeenCalledTimes(1));
    expect(sender.mock.calls[0]?.[3]).toMatchObject({
      inputOrigin: 'shortcut',
      retentionSession: { id: original.id, version: original.version },
    });
    expect(sender.mock.calls[0]?.[4]).toMatchObject({ intent: 'daily-report' });
    expect(await inbox.accept(tap)).toBe('opened');
    const restarted = destination();
    expect(await restarted.restore()).toBe('opened');
    expect(await restarted.accept(tap)).toBe('opened');
    expect((await receipt()).rows).toEqual([{ timestamp: tap.deliveredAt }]);
    expect(claimPrompt).toHaveBeenCalledTimes(1);
    expect(sender).toHaveBeenCalledTimes(1);
  } finally {
    detach();
    sessions.dispose();
    fixture.store.dispose();
    fixture.close();
  }
});
