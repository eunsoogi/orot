import { prepareOpenedEncryptedDatabase } from '../src';
import { openSqliteTestDatabase } from './sqliteTestDatabase';

async function tableCount(fixture: ReturnType<typeof openSqliteTestDatabase>) {
  const result = await fixture.database.execute(
    "SELECT count(*) AS count FROM sqlite_master WHERE type = 'table'",
  );
  return result.rows[0]?.count;
}

test('prepares only the supplied open SQLite facade without opening or closing a database', async () => {
  const selected = openSqliteTestDatabase(':memory:');
  const other = openSqliteTestDatabase(':memory:');
  try {
    const closeAsync = jest.fn();
    const database = { ...selected.database, closeAsync };
    await prepareOpenedEncryptedDatabase(database);
    expect(await tableCount(selected)).toBeGreaterThan(0);
    expect(await tableCount(other)).toBe(0);
    expect(closeAsync).not.toHaveBeenCalled();
  } finally {
    selected.close();
    other.close();
  }
});

test('does not enter migrations if the held schema probe retires the original owner', async () => {
  const selected = openSqliteTestDatabase(':memory:');
  try {
    let current = true;
    const execute = jest.fn(selected.database.execute);
    execute.mockImplementationOnce(async (...args) => {
      const result = await selected.database.execute(...args);
      current = false;
      return result;
    });
    const closeAsync = jest.fn();
    const database = { ...selected.database, execute, closeAsync };
    await expect(prepareOpenedEncryptedDatabase(database, () => current)).rejects.toThrow(
      'setup owner retired',
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(closeAsync).not.toHaveBeenCalled();
    expect(await tableCount(selected)).toBe(0);
  } finally {
    selected.close();
  }
});
