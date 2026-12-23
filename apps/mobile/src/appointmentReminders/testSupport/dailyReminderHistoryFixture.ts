import { NativeModules } from 'react-native';
import { act, fireEvent, screen } from '@testing-library/react-native';
import {
  getGenericPassword,
  setGenericPassword,
  STORAGE_TYPE,
} from 'react-native-keychain';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { setup } from '../../ragConversation/testSupport/continuousSessionFixture';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';

/** Hold the same local proof that the selected recovery path invokes. */
export function holdDailyReminderHistoryProof(
  storage: Awaited<ReturnType<typeof setup>>['storage'],
  leaseRefresh: boolean,
) {
  const validate = storage.validateWarmLease;
  const activeVersion = storage.activeSessionVersion;
  let release!: () => void;
  const proof = leaseRefresh
    ? jest.spyOn(storage, 'activeSessionVersion').mockImplementationOnce(
        id =>
          new Promise(resolve => {
            release = () => resolve(activeVersion(id));
          }),
      )
    : jest.spyOn(storage, 'validateWarmLease').mockImplementationOnce(
        (...args) =>
          new Promise(resolve => {
            release = () => resolve(validate(...args));
          }),
      );
  return { proof, releaseProof: () => release() };
}

/** Exercise the actual Retry control or the recovery API for the original owner. */
export async function startDailyReminderHistoryRecovery(input: {
  store: ConversationSessions;
  owner: number;
  original: { id: string; version: number };
  retryLabel: string;
  leaseRefresh: boolean;
}) {
  const { store, owner, original, retryLabel, leaseRefresh } = input;
  const retry = await screen.findByRole('button', { name: retryLabel });
  if (!leaseRefresh) {
    await fireEvent.press(retry);
    const retryFlight = store.retryRestore(owner);
    expect(store.retryRestore(owner)).toBe(retryFlight);
    expect(screen.getByTestId('conversation-history-restoring')).toBeTruthy();
    expect(screen.queryByRole('button', { name: retryLabel })).toBeNull();
    return { retryFlight };
  }
  let retryFlight!: Promise<void>;
  await act(() => {
    retryFlight = store.refreshLease(
      owner,
      original,
      () => store.getSnapshot().activeId === owner,
      new AbortController().signal,
    );
  });
  expect(
    store.getSnapshot().sessions.find(row => row.id === owner),
  ).toMatchObject({ restoring: true, leaseRefreshRequired: true });
  return { retryFlight };
}

/** Seed a protected Conversation whose first page fails only after entry has held it. */
export async function createDailyReminderHistoryFixture() {
  const fixture = await setup();
  const now = '2023-11-15T12:00:00.000Z';
  const question = 'Synthetic saved reminder conversation';
  const generate = jest.fn(async () => {
    throw new Error('Unexpected model execution');
  });
  const provider = new AppleFoundationModelsProvider({
    getAvailability: async () => ({ status: 'available' }),
    generate,
    async *stream() {
      throw new Error('Unexpected model execution');
    },
    cancel: jest.fn(),
  });
  const option = { ...createAppleSelectionOption('available', 4096), provider };
  const model = { providerId: provider.id, modelId: option.modelId };
  const original = await fixture.storage.continuousSession(
    model,
    'synthetic-reminder-thread',
    now,
    new AbortController().signal,
  );
  await fixture.storage.startRequest({
    id: 'synthetic-turn',
    sessionId: original.id,
    sessionVersion: original.version,
    question,
    createdAt: now,
  });
  await fixture.storage.append({
    id: 'synthetic-turn',
    sessionId: original.id,
    createdAt: now,
    question,
    answer: 'Synthetic saved answer',
    ...model,
    status: 'complete',
    sources: [],
    citations: [],
  });

  const openStorage = async () => fixture.storage;
  const read = conversationSavedHistoryDisplayOption(openStorage);
  let failFirstRead!: () => void;
  const firstRead = new Promise<never>((_, reject) => {
    failFirstRead = () => reject(new Error('Synthetic protected read failed'));
  });
  const history = jest.fn(read).mockImplementationOnce(() => firstRead);
  const selection = jest.fn(async () => ({
    status: 'ready' as const,
    selection: model,
    provider,
    modelId: option.modelId,
    option,
    remoteProcessing: false,
    recipient: 'Synthetic on-device',
  }));
  const options = {
    ...fixture.options,
    ...continuousSessionOption(selection, openStorage, () => () => () => true),
    restoreSessionPage: async () => ({
      turns: [],
      taskCards: [],
      nextCursor: null,
    }),
    readSavedHistoryDisplay: history,
  };

  return {
    fixture,
    original,
    question,
    history,
    failFirstRead,
    selection,
    generate,
    options,
  };
}

/** Substitute OS adapters while exercising the app's bridge and protected-intent code. */
export function installDailyReminderBridge(arrivedBeforeMount: boolean) {
  // Feed the native bridge the payload produced by the notification delegate. A
  // historical delivery retains a preparation card and cannot request inference.
  const tap = { kind: 'daily_report', deliveryTimestamp: '1700000000.0' };
  const inbox = arrivedBeforeMount ? [tap] : [];
  const acknowledge = jest.fn(async () => {
    inbox.shift();
  });
  const consume = jest.fn(async () => inbox[0] ?? null);
  Object.assign(NativeModules.AppointmentReminderModule, {
    consumeDailyTarget: consume,
    acknowledgeDailyTarget: acknowledge,
  });
  // Only the OS protection service is simulated. The app still writes and
  // rereads the actual intent schema and SQLite conversation rows.
  const credentials = new Map<
    string | undefined,
    { username: string; password: string }
  >();
  jest
    .mocked(getGenericPassword)
    .mockImplementation(async ({ service } = {}) => {
      const saved = credentials.get(service);
      return saved
        ? {
            ...saved,
            service: service ?? '',
            storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
          }
        : false;
    });
  jest
    .mocked(setGenericPassword)
    .mockImplementation(async (username, password, { service } = {}) => {
      credentials.set(service, { username, password });
      return {
        service: service ?? '',
        storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
      };
    });

  return { tap, inbox, acknowledge, consume };
}
