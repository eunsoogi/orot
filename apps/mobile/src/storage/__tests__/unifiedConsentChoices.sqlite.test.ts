import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { privacyNoticeVersion } from '../../privacy/privacyNoticeVersion';
import {
  createUnifiedConsentChoicesStore,
  setupUnifiedConsentChoices,
} from '../unifiedConsentChoices';

let connection: ReturnType<typeof openSqliteTestDatabase>;
beforeEach(() => {
  connection = openSqliteTestDatabase(':memory:');
});
afterEach(() => connection.close());

const rows = async () =>
  (
    await connection.database.execute(
      'SELECT notice_version, privacy_policy, overseas_transfer FROM unified_consent_choices',
    )
  ).rows;

test('starts unselected and keeps the selection across a reopened store', async () => {
  const store = createUnifiedConsentChoicesStore(connection.database);
  expect(await store.read()).toEqual({ overseasTransfer: false });
  await store.choose({ overseasTransfer: true });
  const reopened = createUnifiedConsentChoicesStore(connection.database);
  expect(await reopened.read()).toEqual({ overseasTransfer: true });
  await reopened.choose({ overseasTransfer: false });
  expect(await store.read()).toEqual({ overseasTransfer: false });
});

test.each([0, 1])(
  'an overseas consent of an earlier version still counts, and its confirmation %s of the policy is not touched',
  async policy => {
    await connection.database.transaction(setupUnifiedConsentChoices);
    await connection.database.execute(
      'INSERT INTO unified_consent_choices VALUES (1, ?, ?, 1)',
      [privacyNoticeVersion, policy],
    );
    const store = createUnifiedConsentChoicesStore(connection.database);
    expect(await store.read()).toEqual({ overseasTransfer: true });
    await store.choose({ overseasTransfer: false });
    await store.choose({ overseasTransfer: true });
    expect(await rows()).toEqual([
      {
        notice_version: privacyNoticeVersion,
        privacy_policy: policy,
        overseas_transfer: 1,
      },
    ]);
  },
);

test('the previous notice starts unselected again without changing its stored row', async () => {
  await connection.database.transaction(setupUnifiedConsentChoices);
  await connection.database.execute(
    'INSERT INTO unified_consent_choices VALUES (1, ?, 1, 1)',
    ['2026-12-29-draft-3'],
  );
  const before = await rows();
  const later = createUnifiedConsentChoicesStore(connection.database);
  expect(await later.read()).toEqual({ overseasTransfer: false });
  expect(await rows()).toEqual(before);
  await later.choose({ overseasTransfer: true });
  expect(await later.read()).toEqual({ overseasTransfer: true });
  expect(await rows()).toEqual([
    {
      notice_version: privacyNoticeVersion,
      privacy_policy: 1,
      overseas_transfer: 1,
    },
  ]);
});
