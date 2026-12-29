import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createUnifiedConsentChoicesStore } from '../unifiedConsentChoices';

let connection: ReturnType<typeof openSqliteTestDatabase>;
beforeEach(() => {
  connection = openSqliteTestDatabase(':memory:');
});
afterEach(() => connection.close());

test('starts unselected and keeps each selection apart across a reopened store', async () => {
  const store = createUnifiedConsentChoicesStore(connection.database);
  expect(await store.read()).toEqual({
    privacyPolicy: false,
    overseasTransfer: false,
  });
  await store.choose({ privacyPolicy: true });
  expect(await store.read()).toEqual({
    privacyPolicy: true,
    overseasTransfer: false,
  });
  await store.choose({ overseasTransfer: true });
  const reopened = createUnifiedConsentChoicesStore(connection.database);
  expect(await reopened.read()).toEqual({
    privacyPolicy: true,
    overseasTransfer: true,
  });
  await reopened.choose({ overseasTransfer: false });
  expect(await store.read()).toEqual({
    privacyPolicy: true,
    overseasTransfer: false,
  });
});

test('a changed notice text starts both rows unselected again', async () => {
  const earlier = createUnifiedConsentChoicesStore(connection.database, 'a');
  await earlier.choose({ privacyPolicy: true, overseasTransfer: true });
  const later = createUnifiedConsentChoicesStore(connection.database, 'b');
  expect(await later.read()).toEqual({
    privacyPolicy: false,
    overseasTransfer: false,
  });
  // The earlier overseas choice does not return with the first new selection.
  await later.choose({ privacyPolicy: true });
  expect(await later.read()).toEqual({
    privacyPolicy: true,
    overseasTransfer: false,
  });
});
