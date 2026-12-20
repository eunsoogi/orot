import { isProtectedReadRefusal } from '../historyReadRefusal';

const witness = (available: boolean | null) =>
  ({ readAvailability: async () => available }) as unknown as Parameters<
    typeof isProtectedReadRefusal
  >[1];

test.each([
  [
    'an explicit native refusal code',
    { code: 'E_PROTECTED_DATA_UNAVAILABLE' },
    null,
    true,
  ],
  [
    'the native refusal text',
    new Error('Protected data is unavailable.'),
    null,
    true,
  ],
  [
    'a file read failure while protected data is unavailable',
    new Error('[op-sqlite] disk I/O error'),
    false,
    true,
  ],
  [
    'an open failure while protected data is unavailable',
    new Error('unable to open database file'),
    false,
    true,
  ],
  [
    'an extended I/O code while protected data is unavailable',
    new Error('SQLite error code: 266'),
    false,
    true,
  ],
  [
    'a file read failure while protected data is available',
    new Error('[op-sqlite] disk I/O error'),
    true,
    false,
  ],
  [
    'a file read failure when availability is unknown',
    new Error('[op-sqlite] disk I/O error'),
    null,
    false,
  ],
  [
    'a corrupt store even while locked',
    new Error('database disk image is malformed'),
    false,
    false,
  ],
  [
    'a missing table',
    new Error('no such table: conversation_session_list'),
    false,
    false,
  ],
])(
  'classifies %s as a lock refusal or not',
  async (_name, error, available, refused) => {
    expect(await isProtectedReadRefusal(error, witness(available))).toBe(
      refused,
    );
  },
);

test('without a native witness only an explicit refusal counts', async () => {
  expect(await isProtectedReadRefusal(new Error('disk I/O error'), null)).toBe(
    false,
  );
  expect(
    await isProtectedReadRefusal(
      new Error('Protected data is unavailable.'),
      null,
    ),
  ).toBe(true);
});
