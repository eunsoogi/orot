import { NativeModules } from 'react-native';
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
      expect(publish).toHaveBeenCalledWith('chart');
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
