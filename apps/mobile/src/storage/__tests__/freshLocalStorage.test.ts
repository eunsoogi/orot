import type { syntheticKeychain } from '../../../test-support/keychainMock';
import { getDatabaseFileState } from '../../backup/nativeBackupMigration';
import { permitFreshLocalStorage } from '../freshLocalStorage';

jest.mock('../officialDatabaseClient', () => ({
  databaseLibraryPath: () => 'library',
}));
jest.mock('../secureDatabase', () => ({ DATABASE_NAME: 'synthetic.db' }));
jest.mock('../../backup/nativeBackupMigration', () => ({
  getDatabaseFileState: jest.fn(),
}));
jest.mock('../deviceKeychain', () => {
  const keychain = require('../../../test-support/keychainMock');
  const { items, module } = keychain.syntheticKeychain();
  return { ...module, items };
});

const KEY = 'com.orot.mobile.database-encryption-key.v1';
const MARKER = 'com.orot.mobile.database-initialization.v1';
const SEEN = 'com.orot.mobile.stored-records-seen-date.v1';
type Synthetic = ReturnType<typeof syntheticKeychain>;
const keychain = jest.requireMock('../deviceKeychain') as Synthetic['module'] &
  Pick<Synthetic, 'items'>;
const { items } = keychain;

beforeEach(() => {
  jest.clearAllMocks();
  items.clear();
  items.set(KEY, { account: 'database', password: 'ab'.repeat(32) });
  items.set(MARKER, { account: 'state', password: 'ready' });
  items.set(SEEN, { account: 'date', password: '2026-12-07' });
  jest.mocked(getDatabaseFileState).mockResolvedValue('missing');
});
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('a permitted fresh start removes only the last-seen date, after the permission', async () => {
  let markerAtRemoval: string | undefined;
  keychain.resetGenericPassword.mockImplementationOnce(async ({ service }) => {
    markerAtRemoval = items.get(MARKER)?.password;
    items.delete(service);
    return true;
  });
  await permitFreshLocalStorage();
  await settle();
  expect(markerAtRemoval).toBe('pending');
  expect(keychain.resetGenericPassword.mock.calls).toEqual([
    [{ service: SEEN }],
  ]);
  expect([...items.keys()]).toEqual([KEY, MARKER]);
  expect(items.get(KEY)?.password).toBe('ab'.repeat(32));
});

test.each([
  [
    'the database came back',
    () => jest.mocked(getDatabaseFileState).mockResolvedValue('present'),
  ],
  ['the key is missing', () => items.delete(KEY)],
  [
    'the permission could not be saved',
    () => keychain.setGenericPassword.mockRejectedValueOnce(new Error('x')),
  ],
])('a fresh start refused because %s keeps the date', async (_, arrange) => {
  arrange();
  await expect(permitFreshLocalStorage()).rejects.toThrow();
  await settle();
  expect(keychain.resetGenericPassword).not.toHaveBeenCalled();
  expect(items.get(SEEN)?.password).toBe('2026-12-07');
});

// Last: the unanswered removal stays queued for the rest of this module.
test.each([
  ['fails', async () => Promise.reject(new Error('x'))],
  ['never answers', () => new Promise<never>(() => {})],
])(
  'a removal that %s neither fails nor holds the fresh start',
  async (_, reset) => {
    keychain.resetGenericPassword.mockImplementationOnce(reset);
    await expect(permitFreshLocalStorage()).resolves.toBeUndefined();
    expect(items.get(MARKER)?.password).toBe('pending');
  },
);
