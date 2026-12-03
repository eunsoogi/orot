import { waitFor } from '@testing-library/react-native';
import {
  getGenericPassword,
  setGenericPassword,
  STORAGE_TYPE,
} from 'react-native-keychain';
import { createDailyReminderConversation } from '../dailyReminderConversation';
import { createDailyReminderDestination } from '../dailyReminderDestination';
import { dailyReminderIntentStore } from '../dailyReminderIntentStore';
import { claimDailyReminderPrompt } from '../dailyReminderPromptReceipt';
import {
  createDailyReminderDelivery,
  parseDailyReminderEntry,
  registerDailyReminderConsumer,
} from '../dailyReminderDelivery';
import { createDailyReminderDrain } from '../dailyReminderDrain';
import { createDailyReminderNavigationWake } from '../dailyReminderNavigationWake';
import { createReminderNavigationDecisions } from '../reminderNavigationDecisions';
import { mountDailyReminderConversationPrompt } from '../dailyReminderPromptRendezvous';
import { setup } from '../../ragConversation/testSupport/continuousSessionFixture';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { createConversationSessions } from '../../ragConversation/conversationSessions';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));

test('one Daily Summary tap survives an external transition settling before busy is reported', async () => {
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
  const externalPermission = Promise.withResolvers<boolean>();
  const guard = jest
    .fn(async () => true)
    .mockImplementationOnce(() => externalPermission.promise);
  controller.registerLeaveGuard(route.key, guard);
  const detach = mountDailyReminderConversationPrompt(
    sessions,
    root.key,
    () => controller.getSnapshot().currentRoute.key === root.key,
    () => sender,
  );
  let unregister: (() => void) | undefined;
  let stopNavigation: (() => void) | undefined;
  let alive = true;
  const retryPermit = Promise.withResolvers<void>();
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

    // Substitute only the unavailable native Keychain adapter. The production
    // intent owner bind, destination and prompt receipt share the same store.
    await fixture.database.execute(
      'CREATE TABLE synthetic_reminder_keychain (service TEXT PRIMARY KEY, username TEXT NOT NULL, password TEXT NOT NULL)',
    );
    jest
      .mocked(getGenericPassword)
      .mockImplementation(async ({ service } = {}) => {
        const { rows } = await fixture.database.execute(
          'SELECT username, password FROM synthetic_reminder_keychain WHERE service = ?',
          [service ?? ''],
        );
        const saved = rows[0];
        return typeof saved?.username === 'string' &&
          typeof saved.password === 'string'
          ? {
              username: saved.username,
              password: saved.password,
              service: service ?? '',
              storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
            }
          : false;
      });
    jest
      .mocked(setGenericPassword)
      .mockImplementation(async (username, password, { service } = {}) => {
        await fixture.database.execute(
          'INSERT OR REPLACE INTO synthetic_reminder_keychain VALUES (?, ?, ?)',
          [service ?? '', username, password],
        );
        return {
          service: service ?? '',
          storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
        };
      });
    const receipt = () =>
      fixture.database.execute(
        'SELECT password AS timestamp FROM synthetic_reminder_keychain WHERE username = ?',
        ['daily-reminder-prompt'],
      );
    const external = controller.requestTabSwitch();
    const busy = Promise.withResolvers<void>();
    const wake = createDailyReminderNavigationWake({
      isSettled: () => !controller.getSnapshot().isTransitioning,
      canWake: () => alive,
      retry: () => drain(),
    });
    const decisions = createReminderNavigationDecisions(
      controller,
      { dailyReportTargets: new Map() } as Parameters<
        typeof createReminderNavigationDecisions
      >[1],
      () => {},
      () => wake.confirm(controller.requestTabSwitchDecision),
    );
    const confirm = async (key: string) => {
      const result = await decisions.daily(key);
      if (controller.getSnapshot().isTransitioning) {
        // Complete the external native navigation after observing busy but
        // before the Daily destination has handled the result.
        externalPermission.resolve(true);
        await external;
      }
      return result;
    };
    const destination = () =>
      createDailyReminderDestination({
        ...dailyReminderIntentStore,
        open: createDailyReminderConversation({
          controller,
          sessions,
          openRoot: key => controller.commitApprovedRoot(key),
          confirm,
          retention,
          promptAllowed: () => true,
          capturePromptRoot: () => () =>
            controller.getSnapshot().currentRoute.key === root.key,
          claimPrompt: claimDailyReminderPrompt,
        }),
        consumeOnOpened: true,
      });
    const inbox = destination();
    unregister = registerDailyReminderConsumer(inbox.accept);
    const payload = {
      kind: 'daily_report',
      deliveryTimestamp: String((Date.now() - 5) / 1000),
    };
    const tap = parseDailyReminderEntry(payload)!;
    let nativeTarget: typeof payload | null = payload;
    const ack = jest.fn(async () => {
      nativeTarget = null;
    });
    let attempts = 0;
    const deliver = createDailyReminderDelivery({
      consume: async () => nativeTarget,
      acknowledge: ack,
      confirm: async () => 'approved',
      onBusy: () => {
        wake.busy();
        busy.resolve();
      },
      unavailable: jest.fn(),
    });
    const drain = createDailyReminderDrain({
      runNavigationAttempt: wake.attempt,
      cleanup: async () => false,
      deliver: async () => {
        if (++attempts > 1) await retryPermit.promise;
        return deliver();
      },
      shouldRestore: async () => false,
      restore: inbox.restore,
      onBusy: wake.busy,
      onClosed: jest.fn(),
    });
    stopNavigation = controller.subscribe(wake.settled);
    // Start one inbox drain, equivalent to a single notification wake.
    const initialDrain = drain();
    await busy.promise;
    expect(sender).not.toHaveBeenCalled();
    expect(ack).not.toHaveBeenCalled();
    expect(await dailyReminderIntentStore.read()).toMatchObject({
      active: true,
    });
    expect((await receipt()).rows).toEqual([]);
    await initialDrain;
    retryPermit.resolve();
    await waitFor(() => expect(ack).toHaveBeenCalledTimes(1));
    expect(await dailyReminderIntentStore.read()).toMatchObject({
      active: false,
      entry: { conversationOwner: original },
    });
    expect((await receipt()).rows).toEqual([
      { timestamp: String(Date.parse(tap.deliveredAt)) },
    ]);
    await waitFor(() => expect(sender).toHaveBeenCalledTimes(1));
    expect(sender.mock.calls[0]?.[3]).toMatchObject({
      inputOrigin: 'shortcut',
      retentionSession: { id: original.id, version: original.version },
    });
    expect(sender.mock.calls[0]?.[4]).toMatchObject({ intent: 'daily-report' });
    expect(attempts).toBe(2);
    expect(guard).toHaveBeenCalledTimes(2);
    const restarted = destination();
    expect(await restarted.restore()).toBe('opened');
    expect(await restarted.accept(tap)).toBe('opened');
    expect((await receipt()).rows).toEqual([
      { timestamp: String(Date.parse(tap.deliveredAt)) },
    ]);
    expect(
      jest
        .mocked(setGenericPassword)
        .mock.calls.filter(
          ([username]) => username === 'daily-reminder-prompt',
        ),
    ).toHaveLength(1);
    expect(sender).toHaveBeenCalledTimes(1);
  } finally {
    alive = false;
    externalPermission.resolve(false);
    retryPermit.resolve();
    stopNavigation?.();
    unregister?.();
    detach();
    sessions.dispose();
    fixture.store.dispose();
    fixture.close();
  }
});
