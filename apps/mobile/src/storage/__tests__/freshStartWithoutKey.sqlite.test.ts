import {
  device,
  KEY_SERVICE,
  MARKER_SERVICE,
  resetDevice,
  setKey,
  setMarker,
  SURVIVING_KEY,
} from '../testSupport/startupDeviceFixture';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';

/* A database that arrived without its key, from the refused start to the
 * start after the confirmed fresh one. The secure open, key and marker code
 * and the migrations are real; the device is simulated. */

const SEEN_SERVICE = 'com.orot.mobile.stored-records-seen-date.v1';
const { items, keychain } = device;
const marker = () => items.get(MARKER_SERVICE)?.password ?? null;

/** Starts the app in a new process on the same simulated iPhone. */
function start() {
  let app!: {
    open: () => Promise<unknown>;
    startFresh: () => Promise<void>;
    recovery: (error: unknown) => string | undefined;
  };
  jest.isolateModules(() => {
    app = {
      open: (require('../secureDatabase') as typeof import('../secureDatabase'))
        .openLocalStorage,
      startFresh: (
        require('../freshLocalStorage') as typeof import('../freshLocalStorage')
      ).permitFreshLocalStorageWithoutKey,
      recovery: (
        require('../storedDataRecovery') as typeof import('../storedDataRecovery')
      ).storedDataRecovery,
    };
  });
  return app;
}

/** What the start screen shows for this start; undefined when it opened. */
async function shown(app = start()) {
  try {
    await app.open();
    return undefined;
  } catch (error) {
    return app.recovery(error) ?? 'other';
  }
}

async function names() {
  const found = await device.stored!.database.execute(
    "SELECT name FROM sqlite_master WHERE name = 'earlier_records'",
  );
  return found.rows.map(row => row.name);
}

beforeEach(async () => {
  jest.clearAllMocks();
  resetDevice();
  items.delete(KEY_SERVICE);
  setMarker(null);
  device.fileState = 'present';
  device.stored = openSqliteTestDatabase(':memory:');
  await device.stored.database.execute(
    'CREATE TABLE earlier_records (id INTEGER)',
  );
});
afterEach(resetDevice);

test.each(['ready', null] as const)(
  'a confirmed fresh start with marker %s keeps the old file, opens an empty database, and the next start is normal',
  async before => {
    setMarker(before);
    items.set(SEEN_SERVICE, { account: 'date', password: '2026-12-07' });
    const old = device.stored;
    const app = start();
    expect(await shown(app)).toBe('key-missing');
    await app.startFresh();
    expect(await shown(app)).toBeUndefined();
    expect(device.aside).toEqual([old]);
    expect(await names()).toEqual([]);
    expect(items.has(SEEN_SERVICE)).toBe(false);
    const key = items.get(KEY_SERVICE)?.password;
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(marker()).toBe('ready');
    // The next start opens the same database with the same key.
    const created = device.stored;
    expect(await shown()).toBeUndefined();
    expect(device.stored).toBe(created);
    expect(items.get(KEY_SERVICE)?.password).toBe(key);
  },
);

test('without a file and a key, a ready marker alone no longer keeps the person out', async () => {
  device.stored?.close();
  device.stored = undefined;
  device.fileState = 'missing';
  setMarker('ready');
  const app = start();
  expect(await shown(app)).toBe('key-missing');
  await app.startFresh();
  expect(await shown(app)).toBeUndefined();
  expect(device.aside).toEqual([]);
  expect(await shown()).toBeUndefined();
});

test.each([
  ['before the confirmation', 0, () => setKey()],
  [
    'directly before the move',
    1,
    () =>
      device.setDatabaseAsideWithoutKey.mockImplementationOnce(async () => {
        setKey();
        return false;
      }),
  ],
])(
  'a key that turns up %s opens the existing records',
  async (_, moves, turnsUp) => {
    const app = start();
    expect(await shown(app)).toBe('key-missing');
    turnsUp();
    await app.startFresh();
    expect(device.setDatabaseAsideWithoutKey).toHaveBeenCalledTimes(moves);
    expect(device.aside).toEqual([]);
    expect(marker()).toBeNull();
    expect(await shown(app)).toBeUndefined();
    expect(await names()).toEqual(['earlier_records']);
    expect(items.get(KEY_SERVICE)?.password).toBe(SURVIVING_KEY);
  },
);

const refuse = async () => {
  throw new Error('synthetic refusal');
};
test.each([
  [
    'the move fails',
    () => device.setDatabaseAsideWithoutKey.mockImplementationOnce(refuse),
  ],
  [
    'the key cannot be read',
    () => keychain.getGenericPassword.mockImplementationOnce(refuse),
  ],
  [
    'the marker cannot be saved',
    () => keychain.setGenericPassword.mockImplementationOnce(refuse),
  ],
  [
    'only sidecars are left',
    () => device.getDatabaseFileState.mockResolvedValueOnce('partial'),
  ],
] as const)('a fresh start changes nothing when %s', async (_, arrange) => {
  for (const before of ['ready', null] as const) {
    setMarker(before);
    items.set(SEEN_SERVICE, { account: 'date', password: '2026-12-07' });
    const old = device.stored;
    const app = start();
    expect(await shown(app)).toBe('key-missing');
    arrange();
    await expect(app.startFresh()).rejects.toThrow();
    expect(device.stored).toBe(old);
    expect(device.aside).toEqual([]);
    expect(marker()).toBe(before);
    expect(items.has(KEY_SERVICE)).toBe(false);
    expect(items.has(SEEN_SERVICE)).toBe(true);
    expect(await shown()).toBe('key-missing');
  }
});

test.each([
  ['before the move', false],
  ['after the move', true],
])('an app that stops %s starts as before or as finished', async (_, moved) => {
  setMarker('ready');
  const app = start();
  expect(await shown(app)).toBe('key-missing');
  const move = device.setDatabaseAsideWithoutKey.getMockImplementation()!;
  const reached = new Promise<void>(resolve => {
    device.setDatabaseAsideWithoutKey.mockImplementationOnce(async () => {
      if (moved) await move();
      resolve();
      return new Promise<never>(() => {});
    });
  });
  app.startFresh().catch(() => undefined);
  await reached;
  expect(await shown()).toBe(moved ? undefined : 'key-missing');
  expect(device.aside).toHaveLength(moved ? 1 : 0);
});

test.each([
  ['before the move', false],
  ['after the move', true],
])(
  'without a file, an app that stops %s asks again instead of opening an empty database beside the old files',
  async (_, moved) => {
    device.stored?.close();
    device.stored = undefined;
    device.fileState = 'missing';
    setMarker('ready');
    const app = start();
    expect(await shown(app)).toBe('key-missing');
    const reached = new Promise<void>(resolve => {
      (moved
        ? keychain.setGenericPassword
        : device.setDatabaseAsideWithoutKey
      ).mockImplementationOnce(async () => {
        resolve();
        return new Promise<never>(() => {});
      });
    });
    app.startFresh().catch(() => undefined);
    await reached;
    expect(marker()).toBe('ready');
    const next = start();
    expect(await shown(next)).toBe('key-missing');
    await next.startFresh();
    expect(await shown(next)).toBeUndefined();
    expect(await shown()).toBeUndefined();
  },
);

test('a key that cannot be read is not reported as missing', async () => {
  device.openNative.mockResolvedValue(null);
  keychain.getGenericPassword.mockImplementation(refuse);
  try {
    expect(await shown()).toBe('other');
  } finally {
    keychain.getGenericPassword.mockImplementation(
      async ({ service }: { service: string }) => {
        const item = items.get(service);
        return item
          ? {
              service,
              username: item.account,
              password: item.password,
              storage: 'keychain' as const,
            }
          : false;
      },
    );
  }
});
