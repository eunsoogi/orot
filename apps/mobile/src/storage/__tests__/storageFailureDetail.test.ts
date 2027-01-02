import {
  errorKindLabel,
  messageDigestLabel,
  sqliteFailureLabel,
} from '../storageFailureDetail';
import {
  lastStorageOpenFailureStep,
  noteStorageOpenOutcome,
} from '../storageOpenStep';

test.each([
  ['SQLite error code: 5, description: database is locked', 'BUSY'],
  [
    'SQLite error code: 19, description: UNIQUE constraint failed: meal_photos.content_hash',
    'CONSTRAINT',
  ],
  [
    'SQLite error code: 1, description: no such table: visit_preparations',
    'NO_TABLE',
  ],
  ['SQLite error code: 26, description: file is not a database', 'NOTADB'],
  ['SQLite error code: 13, description: x', 'CODE_13'],
  ['Native database transaction control failed (5)', 'CODE_5'],
])('labels the SQLite result of %s', (message, label) => {
  expect(sqliteFailureLabel(new Error(message))).toBe(label);
});

test('app and native refusals carry no SQLite label', () => {
  expect(sqliteFailureLabel('Canonical database open failed')).toBeUndefined();
  expect(sqliteFailureLabel({ code: '-25308' })).toBeUndefined();
});

test('the error kind is a class name or a fixed word', () => {
  expect(errorKindLabel(new TypeError('x'))).toBe('TypeError');
  expect(errorKindLabel('Canonical database open failed')).toBe('string');
  expect(errorKindLabel(Object.assign(new Error('x'), { name: 'a b/c' }))).toBe(
    'Error',
  );
  expect(errorKindLabel(undefined)).toBe('undefined');
});

test('the digest is a stable FNV-1a value and never the message', () => {
  const secret = '/private/var/mobile/orot-secure.db: {"name":"synthetic"}';
  const digest = messageDigestLabel(new Error(secret));
  expect(digest).toMatch(/^[0-9a-f]{8}$/);
  expect(messageDigestLabel(secret)).toBe(digest);
  // FNV-1a 32 of the empty string is its offset basis.
  expect(messageDigestLabel('')).toBe('811c9dc5');
  expect(messageDigestLabel({})).toBe('none');
});

test('a successful open clears the step of an earlier failure', () => {
  noteStorageOpenOutcome('migration');
  expect(lastStorageOpenFailureStep()).toBe('migration');
  noteStorageOpenOutcome(undefined);
  expect(lastStorageOpenFailureStep()).toBeUndefined();
});
