import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { open } from '@op-engineering/op-sqlite';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { validOverviewDatabaseKey } from '../../storage/overviewKeychainReadiness';
import { createSecureOverviewReader } from '../../storage/secureOverviewReader';
import { fixture } from '../../storage/testSupport/secureOverviewReaderFixture';
import {
  loadOverviewMetrics,
  projectOverviewMetricSnapshot,
} from './metricLoader';
import { useOverviewMetrics } from './useOverviewMetrics';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('@op-engineering/op-sqlite', () => ({
  open: jest.fn(),
  isSQLCipher: () => true,
  IOS_LIBRARY_PATH: 'synthetic-library',
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('./metricLoader', () => ({
  loadOverviewMetrics: jest.fn(),
  projectOverviewMetricSnapshot: jest.fn(),
}));
jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  Object.defineProperties(actual, {
    AppState: {
      configurable: true,
      value: { currentState: 'active', addEventListener: jest.fn() },
    },
    NativeModules: { configurable: true, value: {} },
    NativeEventEmitter: { configurable: true, value: jest.fn() },
  });
  return actual;
});

type Wake = (
  event:
    | { kind: 'protectedData'; available: boolean }
    | { kind: 'phase' | 'foreground' },
) => void;

test.each([
  'null-key',
  'invalid-key',
  'rejected-key',
  'native-denied',
  'keychain-locked',
  'wake-before-active',
  'replaced-owner',
  'no-event',
  'one-wake',
] as const)(
  'late positive readiness after retry exhaustion: %s',
  async fault => {
    jest.clearAllMocks();
    const stock = fixture();
    const publish = jest.fn();
    const denial = jest.fn();
    const key = jest.fn<Promise<string | null>, []>();
    const keyLocked = [
      'keychain-locked',
      'wake-before-active',
      'replaced-owner',
      'no-event',
      'one-wake',
    ].includes(fault);
    const markRefusal = keyLocked || fault === 'native-denied';
    const validKey = 'a'.repeat(64);
    if (fault === 'native-denied') {
      key.mockResolvedValue(validKey);
      stock.protectedDataAvailable.mockResolvedValue(false);
    } else if (keyLocked) {
      key.mockRejectedValue(
        Object.assign(new Error('Synthetic locked keychain'), {
          code: '-25308',
        }),
      );
    } else if (fault === 'invalid-key') {
      key.mockResolvedValue('malformed-cipher-key');
    } else if (fault === 'null-key') {
      key.mockResolvedValue(null);
    } else {
      key.mockRejectedValue(new Error('Synthetic Keychain bridge unavailable'));
    }
    let currentOwner: typeof stock.writer | null = stock.writer;
    const exact = createSecureOverviewReader(
      stock.ready,
      () => currentOwner,
      async () => validOverviewDatabaseKey(await key()),
      'synthetic.db',
    );
    expect(
      await exact(new Date(), new AbortController().signal, publish, denial),
    ).toBe('discarded');
    expect(denial).toHaveBeenCalledTimes(markRefusal ? 1 : 0);
    expect(stock.protectedDataAvailable).toHaveBeenCalledTimes(
      fault === 'native-denied' ? 1 : 0,
    );
    expect(open).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();

    key.mockClear();
    stock.protectedDataAvailable.mockClear();
    const observed = jest.fn(exact);
    const settings = jest.requireMock('../../storage/secureDatabase');
    settings.readIsolatedOverview = observed;
    let wake: Wake | undefined;
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () =>
        AppState.currentState === 'inactive' ? 'inactive' : 'active',
      begin: jest.fn(async () => false),
      end: jest.fn(),
      isActive: jest.fn(async () => false),
      protectedDataAvailable: async () => null, // The separate workout reader has no witness here.
      subscribe: listener => {
        wake = listener;
        return jest.fn();
      },
    });
    expect(AppState.currentState).toBe('active');
    const hook = await renderHook(() => useOverviewMetrics());
    try {
      await waitFor(() => expect(hook.result.current.state).toBe('failed'));
      expect(observed).toHaveBeenCalledTimes(3);
      expect(key).toHaveBeenCalledTimes(3);
      expect(open).not.toHaveBeenCalled();
      expect(settings.openLocalAgentMemoryDatabase).not.toHaveBeenCalled();
      expect(loadOverviewMetrics).not.toHaveBeenCalled();

      if (fault === 'one-wake') {
        await act(async () =>
          wake?.({ kind: 'protectedData', available: true }),
        );
        await waitFor(() => expect(observed).toHaveBeenCalledTimes(6));
        await waitFor(() => expect(hook.result.current.state).toBe('failed'));
      }
      const exhausted = observed.mock.calls.length;
      if (fault === 'replaced-owner')
        currentOwner = Object.create(stock.writer) as typeof stock.writer;
      key.mockResolvedValue(validKey);
      stock.protectedDataAvailable.mockResolvedValue(true);
      expect(wake).toBeDefined();
      if (fault === 'wake-before-active') {
        AppState.currentState = 'inactive';
        await act(async () => wake?.({ kind: 'phase' }));
      }
      if (fault !== 'no-event')
        await act(async () =>
          wake?.({ kind: 'protectedData', available: true }),
        );
      if (fault === 'wake-before-active') {
        expect(observed).toHaveBeenCalledTimes(3);
        expect(open).not.toHaveBeenCalled();
        AppState.currentState = 'active';
        await act(async () => wake?.({ kind: 'foreground' }));
      }
      if (
        fault === 'native-denied' ||
        fault === 'keychain-locked' ||
        fault === 'wake-before-active'
      ) {
        await waitFor(() => expect(hook.result.current.state).toBe('ready'));
        if (fault === 'wake-before-active')
          await act(async () => {
            wake?.({ kind: 'protectedData', available: true });
            wake?.({ kind: 'foreground' });
          });
        expect(observed).toHaveBeenCalledTimes(4);
        expect(open).toHaveBeenCalledWith(
          expect.objectContaining({
            encryptionKey: validKey,
            readOnly: true,
            failOnCreate: true,
          }),
        );
        expect(projectOverviewMetricSnapshot).toHaveBeenCalledTimes(1);
        expect(stock.events).toContain('close');
      } else {
        // Exact current behavior: an earlier key refusal has no positive-wake
        // eligibility. Hold the same owner; its now-good key never gets read.
        expect(hook.result.current.state).toBe('failed');
        expect(observed).toHaveBeenCalledTimes(exhausted);
        expect(open).not.toHaveBeenCalled();
        // Explicit current retry is the matched positive control.
        if (fault !== 'replaced-owner') {
          await act(async () => hook.result.current.retry());
          await waitFor(() => expect(hook.result.current.state).toBe('ready'));
          expect(observed).toHaveBeenCalledTimes(exhausted + 1);
        }
      }
      expect(settings.openLocalAgentMemoryDatabase).not.toHaveBeenCalled();
      expect(loadOverviewMetrics).not.toHaveBeenCalled();
      expect(stock.rawWriter.execute).not.toHaveBeenCalled();
      expect(stock.rawWriter.transaction).not.toHaveBeenCalled();
    } finally {
      AppState.currentState = 'active';
      await hook.unmount();
    }
  },
);
