import { act, render, screen, waitFor } from '@testing-library/react-native';
import {
  AccessibilityInfo,
  AppState,
  DeviceEventEmitter,
  type AppStateStatus,
} from 'react-native';
import type { SqlDatabase } from '@orot/storage';
import App from '../App';
import * as sessionOptions from '../src/aiFeatures/integration/conversationSessionOptions';
import * as featureServices from '../src/aiFeatures/integration/featureServices';
import { todayIdentity } from '../src/aiFeatures/integration/dailyReportTodayIdentity';
import { t } from '../src/i18n';
import { setup } from '../src/ragConversation/testSupport/continuousSessionFixture';
import { conversationSavedHistoryDisplayOption } from '../src/aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { installDailyReminderBridge } from '../src/appointmentReminders/testSupport/dailyReminderHistoryFixture';
import { dailyReminderIntentStore } from '../src/appointmentReminders/dailyReminderIntentStore';

/* Hosts the configured App for Daily Summary reminder taps. The caller's test
 * module mocks react-native-keychain, backup support and the safe area. */

export type Entry = 'cold' | 'warm' | 'foreground';
export const savedAnswer = 'Synthetic saved reminder answer';

/**
 * Tapping the Daily Summary reminder hosts the configured App over a
 * synthetic archive. Only OS adapters are substituted (notification inbox,
 * keychain, app phase); the model request is a counting double, so no model
 * or provider runs and no personal record is used.
 */
export async function hostReminderEntry(
  entry: Entry,
  options: {
    duplicateDelivery?: boolean;
    /** Fail the first reads of the production History display reader. */
    failedDisplayReads?: number;
    /** Seed one saved turn that the display reader shows. */
    savedDisplayTurn?: boolean;
  } = {},
) {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const fixture = await setup();
  serializeTransactions(fixture.database);
  const send = jest.fn(async () => ({ status: 'no_evidence' as const }));
  const previousCreate = featureServices.createAiFeatureServices;
  jest
    .spyOn(featureServices, 'createAiFeatureServices')
    .mockImplementation((...args) => ({
      ...previousCreate(...args),
      sendRagMessage: send as never,
    }));
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  // Every model lookup the root Conversation makes, and its attached lease.
  const lookups: string[] = [];
  const continuousSession = async (signal: AbortSignal) => {
    const target = await fixture.options.continuousSession(signal);
    lookups.push(target.id);
    return target;
  };
  let displayReads = 0;
  const display = conversationSavedHistoryDisplayOption(
    async () => fixture.storage,
  );
  const emptyPage = { turns: [], taskCards: [], nextCursor: null };
  const savedId = options.savedDisplayTurn
    ? await seedDisplayTurn(fixture.storage)
    : undefined;
  jest
    .spyOn(sessionOptions, 'createConversationSessionOptions')
    .mockReturnValue({
      ...fixture.options,
      // The production History display reader over the synthetic archive.
      readSavedHistoryDisplay: (async (...args: never[]) => {
        displayReads += 1;
        if (displayReads <= (options.failedDisplayReads ?? 0))
          throw new Error('Synthetic transient protected read failure');
        return (display as (...a: never[]) => unknown)(...args);
      }) as never,
      restoreSessionPage: async () => emptyPage,
      continuousSession,
    } as never);
  const phaseListeners = new Set<(state: AppStateStatus) => void>();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((type, listener) => {
      if (type === 'change') phaseListeners.add(listener as never);
      return {
        remove: () => phaseListeners.delete(listener as never),
      } as never;
    });
  const setPhase = (state: AppStateStatus) =>
    act(async () => {
      AppState.currentState = state;
      phaseListeners.forEach(listener => listener(state));
    });
  const errors: string[] = [];
  const consoleError = jest
    .spyOn(console, 'error')
    .mockImplementation((...values) => {
      errors.push(String(values[0]));
    });
  const bridge = installDailyReminderBridge(entry === 'cold');
  // A same-day delivery, so the reminder may request the summary.
  bridge.tap.deliveryTimestamp = String((Date.now() - 5_000) / 1000);
  if (entry === 'cold' && options.duplicateDelivery)
    bridge.inbox.push(bridge.tap);
  const emitTap = (count = 1) =>
    act(async () => {
      for (let i = 0; i < count; i++) {
        bridge.inbox.push(bridge.tap);
        DeviceEventEmitter.emit('appointmentReminderOpened');
      }
    });
  const app = await render(<App />);
  return {
    send,
    lookups,
    displayReads: () => displayReads,
    savedId,
    errors,
    bridge,
    emitTap,
    async enter() {
      if (entry === 'cold') return;
      // The app is already running with its Conversation attached.
      await waitFor(() => expect(lookups.length).toBeGreaterThan(0), {
        timeout: 60_000,
      });
      if (entry === 'warm') {
        await setPhase('background');
        bridge.inbox.push(bridge.tap);
        if (options.duplicateDelivery) bridge.inbox.push(bridge.tap);
        await setPhase('active');
        await act(async () => {
          DeviceEventEmitter.emit('appointmentReminderOpened');
        });
      } else await emitTap(options.duplicateDelivery ? 2 : 1);
    },
    async finish() {
      try {
        await app.unmount();
      } finally {
        consoleError.mockRestore();
        fixture.store.dispose();
        fixture.close();
        AppState.currentState = phase;
        jest.restoreAllMocks();
      }
    },
  };
}

/** The app's native connection queues transactions; the test SQLite does not. */
function serializeTransactions(database: SqlDatabase) {
  const transaction = database.transaction.bind(database);
  let queue: Promise<unknown> = Promise.resolve();
  database.transaction = operation => {
    const run = queue.then(() => transaction(operation));
    queue = run.catch(() => {});
    return run;
  };
}

/** One completed synthetic turn in the Conversation the fixture selects. */
async function seedDisplayTurn(
  storage: Awaited<ReturnType<typeof setup>>['storage'],
) {
  const now = '2026-11-16T00:00:00.000Z';
  const model = { providerId: 'synthetic', modelId: 'a' };
  const target = await storage.continuousSession(
    model,
    'synthetic-saved-thread',
    now,
    new AbortController().signal,
  );
  const turn = {
    id: 'synthetic-saved-turn',
    sessionId: target.id,
    createdAt: now,
    question: 'Synthetic saved reminder question',
  };
  await storage.startRequest({ ...turn, sessionVersion: target.version });
  await storage.append({
    ...turn,
    answer: savedAnswer,
    ...model,
    status: 'complete',
    sources: [],
    citations: [],
  });
  return target.id;
}

export type Host = Awaited<ReturnType<typeof hostReminderEntry>>;

export async function expectSummaryOnce(host: Host) {
  await waitFor(() => expect(host.send).toHaveBeenCalledTimes(1), {
    timeout: 90_000,
  });
  await waitFor(() =>
    expect(host.bridge.acknowledge).toHaveBeenCalledWith(
      host.bridge.tap.deliveryTimestamp,
    ),
  );
  const call = host.send.mock.calls[0] as unknown[];
  expect(call[0]).toBe(t('dailyReport.title'));
  expect(call[4]).toMatchObject({
    intent: 'daily-report',
    reportRequest: todayIdentity(),
  });
  // The original Conversation owns the request; no other one was started.
  const attached = host.lookups.at(-1);
  expect(await dailyReminderIntentStore.read()).toMatchObject({
    active: false,
    entry: { conversationOwner: { id: attached } },
  });
  expect(new Set(host.lookups).size).toBe(1);
  // A reminder entry must not keep looking the model up in a loop.
  expect(host.lookups.length).toBeLessThanOrEqual(3);
  expect(
    screen.queryByText(t('ragConversation.history.restoreFailed')),
  ).toBeNull();
  expect(
    host.errors.filter(message => message.includes('Maximum update depth')),
  ).toEqual([]);
}
