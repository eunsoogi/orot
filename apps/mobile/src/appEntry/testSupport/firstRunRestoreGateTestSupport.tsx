import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { FirstRunRestoreGate } from '../FirstRunRestoreGate';
import type { FirstRunRestoreGateDependencies } from '../useFirstRunRestore';

export const offer = {
  snapshotID: 'snap-1',
  createdAt: Date.now(),
  deviceLabel: '내 iPhone',
  schemaVersion: 22,
  totalCipherSize: 4_000_000,
  keyID: 'aa',
  keyAvailable: true,
};

export const installResult = {
  placedFiles: 3,
  unchangedFiles: 0,
  movedAsideFiles: 2,
  skippedFiles: 0,
  preserved: true,
  consentsRemoved: false,
};

/** A first run without a database that finds `offer` over Wi-Fi. */
export function setup(
  overrides: Partial<FirstRunRestoreGateDependencies> = {},
) {
  const native = {
    restoreOffers: jest.fn(async () => [offer]),
    hasRestoreKey: jest.fn(async () => true),
    prepareRestore: jest.fn(),
    installRestore: jest.fn(),
    discardRestore: jest.fn(),
    cancelRestore: jest.fn(async () => null),
    conditions: jest.fn(async () => ({ network: 'wifi' })),
  };
  const dependencies: FirstRunRestoreGateDependencies = {
    native,
    databaseFileState: jest.fn(async () => 'missing' as const),
    initializationState: jest.fn(async () => null),
    hasDatabaseKey: jest.fn(async () => false),
    availability: jest.fn(async () => 'available'),
    restore: jest.fn(async () => installResult),
    ...overrides,
  };
  return { native, dependencies };
}

export const renderGate = async (
  dependencies: FirstRunRestoreGateDependencies | undefined,
) => {
  await render(
    <FirstRunRestoreGate dependencies={dependencies}>
      <Text>app</Text>
    </FirstRunRestoreGate>,
  );
  await act(async () => {});
};

export const press = async (testID: string) => {
  await act(async () => {
    fireEvent.press(screen.getByTestId(testID));
  });
};

/** Runs fake timers forward and lets the promises they started settle. */
export const advance = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await act(async () => {});
};

/** A promise the test settles by hand. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
