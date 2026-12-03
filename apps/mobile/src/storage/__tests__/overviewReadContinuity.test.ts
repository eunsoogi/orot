import { AppState, DeviceEventEmitter, NativeModules } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { bindOverviewReadContinuity } from '../overviewReadContinuity';
import { guardedNativeDatabase } from '../protectedReadEpoch';

const currentGeneration = '01010101-0101-0101-0101-010101010101';
const nextGeneration = '02020202-0202-0202-0202-020202020202';

test.each(['stalled', 'rejected'] as const)(
  'an optional native witness cannot stall the stock chart confirmation or publication: %s',
  async outcome => {
    const handle = openSqliteTestDatabase(':memory:');
    const owner = guardedNativeDatabase(handle.database);
    const previous = NativeModules.ConversationExecutionModule;
    let release!: (value: string) => void;
    const held = new Promise<string>(resolve => {
      release = resolve;
    });
    const read = jest.fn(() =>
      outcome === 'stalled'
        ? held
        : Promise.reject(new Error('synthetic witness unavailable')),
    );
    NativeModules.ConversationExecutionModule = {
      encounterProtectedDataGeneration: read,
    };
    const publish = jest.fn();
    const confirm = jest.fn(async () => true);
    try {
      const binder = bindOverviewReadContinuity(
        { owner, ownerIsCurrent: () => true, protectedChart: true, publish },
        confirm,
      );
      expect(read).toHaveBeenCalledTimes(1);
      expect(await binder.confirm()).toBe(true);
      binder.publish('chart');
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledWith('chart', expect.any(Function));
      const proof = publish.mock.calls[0]?.[1];
      expect(await proof()).toBe(false);
      release(currentGeneration);
      await held;
      // Resolution delivers the original witness without republishing payload.
      await Promise.resolve();
      expect(await proof()).toBe(outcome === 'stalled');
      expect(publish).toHaveBeenCalledTimes(1);
    } finally {
      release(currentGeneration);
      await held;
      NativeModules.ConversationExecutionModule = previous;
      handle.close();
    }
  },
);

test.each(['same', 'native-lock', 'committed-writer-change'] as const)(
  'optional binder returns only current foreground reuse proof: %s',
  async outcome => {
    const handle = openSqliteTestDatabase(':memory:');
    const owner = guardedNativeDatabase(handle.database);
    const previous = NativeModules.ConversationExecutionModule;
    let native = currentGeneration;
    NativeModules.ConversationExecutionModule = {
      encounterProtectedDataGeneration: async () => native,
    };
    const publish = jest.fn();
    try {
      await owner.execute('CREATE TABLE continuity (value INTEGER)');
      const binder = bindOverviewReadContinuity(
        { owner, ownerIsCurrent: () => true, protectedChart: true, publish },
        async () => true,
      );
      await Promise.resolve();
      expect(await binder.confirm()).toBe(true);
      binder.publish('chart');
      const proof = publish.mock.calls[0]?.[1];
      expect(typeof proof).toBe('function');
      if (outcome === 'native-lock') native = nextGeneration;
      if (outcome === 'committed-writer-change')
        await owner.execute('INSERT INTO continuity VALUES (1)');
      expect(await proof()).toBe(outcome === 'same');
    } finally {
      NativeModules.ConversationExecutionModule = previous;
      handle.close();
    }
  },
);

test.each(['native-lock', 'committed-writer-change'] as const)(
  'a positive late witness cannot authorize retired foreground data: %s',
  async outcome => {
    const handle = openSqliteTestDatabase(':memory:');
    const owner = guardedNativeDatabase(handle.database);
    const previous = NativeModules.ConversationExecutionModule;
    let resolve!: (value: string) => void;
    const held = new Promise<string>(accept => {
      resolve = accept;
    });
    const read = jest
      .fn(async (): Promise<string> =>
        outcome === 'native-lock' ? nextGeneration : currentGeneration,
      )
      .mockImplementationOnce(() => held);
    NativeModules.ConversationExecutionModule = {
      encounterProtectedDataGeneration: read,
    };
    const publish = jest.fn();
    try {
      await owner.execute('CREATE TABLE late_continuity (value INTEGER)');
      const binder = bindOverviewReadContinuity(
        { owner, ownerIsCurrent: () => true, protectedChart: true, publish },
        async () => true,
      );
      binder.publish('chart');
      const proof = publish.mock.calls[0]?.[1];
      expect(await proof()).toBe(false);
      resolve(currentGeneration);
      await held;
      if (outcome === 'committed-writer-change')
        await owner.execute('INSERT INTO late_continuity VALUES (1)');
      expect(await proof()).toBe(false);
      expect(publish).toHaveBeenCalledTimes(1);
    } finally {
      resolve(currentGeneration);
      NativeModules.ConversationExecutionModule = previous;
      handle.close();
    }
  },
);

test.each(['before-away', 'after-return', 'window', 'lock', 'writer'] as const)(
  'a delayed chart receipt must attest the exact earlier native foreground: %s',
  async outcome => {
    const handle = openSqliteTestDatabase(':memory:');
    const owner = guardedNativeDatabase(handle.database);
    const previous = NativeModules.ConversationExecutionModule;
    const previousPhase = AppState.currentState;
    AppState.currentState = 'active';
    const window = '03030303-0303-0303-0303-030303030303';
    const otherWindow = '04040404-0404-0404-0404-040404040404';
    type Stamp = { lock: string; window: string; active: number };
    let releaseOriginal!: (value: Stamp) => void;
    const original = new Promise<Stamp>(resolve => {
      releaseOriginal = resolve;
    });
    let releaseResume!: (value: Stamp) => void;
    const resume = new Promise<Stamp>(resolve => {
      releaseResume = resolve;
    });
    const native = jest
      .fn()
      .mockImplementationOnce(() => original)
      .mockImplementationOnce(() => resume);
    let readiness: 'pending' | 'ready' = 'pending';
    const readReadiness = jest.fn(async () => readiness);
    NativeModules.ConversationExecutionModule = {
      addListener() {},
      removeListeners() {},
      overviewChartForegroundStamp: native,
      overviewSceneReadiness: readReadiness,
    };
    const initial = {
      lock: currentGeneration,
      window,
      active: outcome === 'after-return' ? 2 : 1,
    };
    const resumed = {
      lock: outcome === 'lock' ? nextGeneration : currentGeneration,
      window: outcome === 'window' ? otherWindow : window,
      active: 2,
    };
    const publish = jest.fn();
    try {
      await owner.execute('CREATE TABLE retained_chart (value INTEGER)');
      const binder = bindOverviewReadContinuity(
        { owner, ownerIsCurrent: () => true, protectedChart: true, publish },
        async () => true,
      );
      binder.publish('chart');
      // The stock payload publication does not wait for its initial witness.
      expect(publish).toHaveBeenCalledTimes(1);
      const proof = publish.mock.calls[0]?.[1];
      expect(await proof()).toBe(false);
      if (outcome === 'writer')
        await owner.execute('INSERT INTO retained_chart VALUES (1)');
      const observed = jest.fn();
      jest.useFakeTimers();
      const borrowed = proof.afterForeground(
        () => true,
        new AbortController().signal,
      );
      const completion = borrowed.then(observed);
      await jest.advanceTimersByTimeAsync(0);
      expect(readReadiness).toHaveBeenCalledTimes(outcome === 'writer' ? 0 : 1);
      expect(native).toHaveBeenCalledTimes(1);
      if (outcome !== 'writer') expect(observed).not.toHaveBeenCalled();
      readiness = 'ready';
      DeviceEventEmitter.emit('ConversationExecutionChanged', {
        kind: 'overview-scene',
      });
      releaseResume(resumed);
      await resume;
      await jest.advanceTimersByTimeAsync(5_000);
      if (outcome === 'before-away') expect(observed).not.toHaveBeenCalled();
      releaseOriginal(initial);
      expect(await borrowed).toBe(outcome === 'before-away');
      await completion;
      expect(native).toHaveBeenCalledTimes(outcome === 'writer' ? 1 : 2);
      expect(publish).toHaveBeenCalledTimes(1);
    } finally {
      releaseOriginal(initial);
      releaseResume(resumed);
      jest.useRealTimers();
      NativeModules.ConversationExecutionModule = previous;
      AppState.currentState = previousPhase;
      handle.close();
    }
  },
);
