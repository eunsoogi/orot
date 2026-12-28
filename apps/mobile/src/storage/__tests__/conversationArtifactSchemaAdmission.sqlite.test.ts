import '../../../test-support/mocks/ownedMemoryDatabase';
import { openLocalConversationArchiveDatabase } from '../secureConversationArchiveDatabase';
import {
  openLocalAgentMemoryDatabase,
  isCurrentLocalAgentMemoryDatabase,
} from '../secureDatabase';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';

test('shares one successful schema transaction only for the exact owner', async () => {
  const fixture = await healthContextFixture();
  const first = {
    execute: fixture.database.execute,
    transaction: jest.fn(fixture.database.transaction),
  };
  const second = {
    execute: fixture.database.execute,
    transaction: jest.fn(fixture.database.transaction),
  };
  let current = true;
  try {
    await first.execute('CREATE TABLE synthetic_ordinary_row (value INTEGER)');
    const wrap = () => createConversationArtifactStorage(first, () => current);
    first.transaction.mockRejectedValueOnce(
      new Error('Synthetic failed setup'),
    );
    await expect(wrap().currentGeneration()).rejects.toThrow('failed setup');
    const baseline = first.transaction.mock.calls.length;
    const values = await Promise.all([
      wrap().currentGeneration(),
      wrap().currentGeneration(),
    ]);
    expect(values[0]).toBe(values[1]);
    await wrap().currentGeneration();
    expect(first.transaction.mock.calls.length - baseline).toBe(1);
    const version = () => first.execute('PRAGMA schema_version');
    const before = await version();
    await first.execute('INSERT INTO synthetic_ordinary_row VALUES (1)');
    await expect(
      first.transaction(async tx => {
        await tx.execute('CREATE TABLE synthetic_rollback (value INTEGER)');
        throw new Error('synthetic rollback');
      }),
    ).rejects.toThrow('synthetic rollback');
    expect(await version()).toEqual(before);
    const beforeReuse = first.transaction.mock.calls.length;
    await wrap().currentGeneration();
    expect(first.transaction.mock.calls.length).toBe(beforeReuse);
    await first.execute('CREATE TABLE synthetic_schema_change (value INTEGER)');
    expect(await version()).not.toEqual(before);
    await Promise.all([wrap().currentGeneration(), wrap().currentGeneration()]);
    expect(first.transaction.mock.calls.length - beforeReuse).toBe(1);

    current = false;
    const retired = wrap().currentGeneration();
    await expect(retired).rejects.toThrow('owner retired');
    await expect(retired).rejects.toMatchObject({
      name: 'RetainedSourceInvalidError',
      reason: 'stale',
    });
    await expect(
      createConversationArtifactStorage(second).currentGeneration(),
    ).resolves.toBe(values[0]);
    expect(second.transaction).toHaveBeenCalledTimes(1);
  } finally {
    fixture.close();
  }
});

test('a caller cannot receive a ready facade retired during real migration', async () => {
  const fixture = await healthContextFixture();
  let enter!: () => void;
  const entered = new Promise<void>(resolve => {
    enter = resolve;
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  let live = true;
  const original = fixture.database;
  const owner: typeof original = {
    execute: original.execute,
    transaction: operation =>
      original.transaction(async tx => {
        await operation(tx);
        enter();
        await held;
      }),
  };
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(owner);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === owner && live);
  try {
    const first = openLocalConversationArchiveDatabase();
    const second = openLocalConversationArchiveDatabase();
    const outcomes = Promise.allSettled([first, second]);
    await entered;
    live = false;
    release();
    expect(await outcomes).toEqual([
      {
        status: 'rejected',
        reason: new Error('Conversation archive database owner retired.'),
      },
      {
        status: 'rejected',
        reason: new Error('Conversation archive database owner retired.'),
      },
    ]);
  } finally {
    release();
    fixture.close();
  }
});

test('schema replacement between migration and acknowledgement cannot publish readiness', async () => {
  const fixture = await healthContextFixture();
  const raw = fixture.database;
  let replace = true;
  const owner: typeof raw = {
    execute: raw.execute,
    transaction: async operation => {
      await raw.transaction(operation);
      if (!replace) return;
      replace = false;
      await raw.execute(
        'CREATE TABLE synthetic_late_schema_change (value INTEGER)',
      );
    },
  };
  try {
    const wrap = () => createConversationArtifactStorage(owner);
    await expect(wrap().currentGeneration()).rejects.toThrow(
      'schema changed during setup',
    );
    await expect(wrap().currentGeneration()).resolves.toEqual(
      expect.any(Number),
    );
  } finally {
    fixture.close();
  }
});
