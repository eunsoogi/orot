import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createAppearanceStore } from '../appearanceStore';

jest.unmock('../appearanceStore');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));

test('stores a coherent pair, preserves it on failed replacement, and supports clear', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    const store = createAppearanceStore(async () => connection.database);
    expect(await store.load()).toBeNull();
    await store.save({ avatar: 'neutral', name: '  한글  ' });
    expect(await store.load()).toEqual({ avatar: 'neutral', name: '한글' });
    await connection.database.execute(
      "CREATE TRIGGER fail_appearance BEFORE INSERT ON assistant_appearance BEGIN SELECT RAISE(ABORT, 'failure'); END",
    );
    await expect(
      store.save({ avatar: 'leaf', name: '새 이름' }),
    ).rejects.toThrow();
    expect(await store.load()).toEqual({ avatar: 'neutral', name: '한글' });
    await connection.database.execute('DROP TRIGGER fail_appearance');
    await store.save({ avatar: 'leaf', name: null });
    expect(await store.load()).toEqual({ avatar: 'leaf', name: null });
    await store.clear();
    expect(await store.load()).toBeNull();
  } finally {
    connection.close();
  }
});

test('a storage read failure is propagated instead of treated as missing', async () => {
  const store = createAppearanceStore(async () => {
    throw new Error('locked');
  });
  // The original failure stays attached to the open step it came from.
  await expect(store.load()).rejects.toMatchObject({
    stage: 'storage-open',
    cause: expect.objectContaining({ message: 'locked' }),
  });
});

test('a read never creates the settings table', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    const store = createAppearanceStore(async () => connection.database);
    expect(await store.load()).toBeNull();
    const tables = await connection.database.execute(
      "SELECT name FROM sqlite_master WHERE name = 'assistant_appearance'",
    );
    expect(tables.rows).toEqual([]);
  } finally {
    connection.close();
  }
});

// The column has TEXT affinity, so numbers are stored as text; a blob is the
// one non-text value the saved schema can hold.
test('a stored blob value opens setup and stays unchanged', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await connection.database.execute(
      'CREATE TABLE assistant_appearance (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), value TEXT NOT NULL)',
    );
    await connection.database.execute(
      "INSERT INTO assistant_appearance VALUES (1, X'7b7d')",
    );
    const store = createAppearanceStore(async () => connection.database);
    expect(await store.load()).toBeNull();
    const row = await connection.database.execute(
      'SELECT typeof(value) AS kind, hex(value) AS bytes FROM assistant_appearance',
    );
    expect(row.rows).toEqual([{ kind: 'blob', bytes: '7B7D' }]);
  } finally {
    connection.close();
  }
});
