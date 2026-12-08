import {
  ExistingDatabaseFileMissingError,
  ExistingDatabaseKeyMissingError,
} from '@orot/storage';
import {
  AppearanceLoadError,
  classifyAppearanceLoadFailure,
} from '../appearanceLoadDiagnostics';

const quiet = { interrupted: false, migrating: false };
const open = (cause: unknown) => new AppearanceLoadError('storage-open', cause);

test.each([
  [open(Object.assign(new Error('x'), { code: '-25308' })), 'KEYCHAIN_LOCKED'],
  [open(Object.assign(new Error('x'), { code: '-34018' })), 'KEYCHAIN_FAILED'],
  [open(new ExistingDatabaseKeyMissingError()), 'KEYCHAIN_KEY_MISSING'],
  [open(new ExistingDatabaseFileMissingError()), 'DATABASE_FILE_MISSING'],
  [
    open('Canonical database protection unavailable'),
    'PROTECTED_DATA_UNAVAILABLE',
  ],
  [open('Canonical database open failed'), 'DATABASE_OPEN_FAILED'],
  [
    open(new Error('The native canonical database was not published.')),
    'CANONICAL_PUBLICATION_REFUSED',
  ],
  [
    new AppearanceLoadError('settings-table', new Error('x')),
    'SETTINGS_READ_FAILED',
  ],
  [
    new AppearanceLoadError('settings-row', new Error('x')),
    'SETTINGS_ROW_INVALID',
  ],
])('classifies a failure by its fixed stage and code', (error, code) => {
  expect(classifyAppearanceLoadFailure(error, quiet)).toContain(`code=${code}`);
});

test('an unclassified failure during a reported upgrade names the migration', () => {
  expect(
    classifyAppearanceLoadFailure(open(new Error('no such column')), {
      interrupted: true,
      migrating: true,
    }),
  ).toBe(
    'stage=assistant_settings_load step=storage-open code=MIGRATION_FAILED protection=interrupted',
  );
});

test('native text, paths and row contents never reach the diagnostic', () => {
  const diagnostic = classifyAppearanceLoadFailure(
    open(new Error('/private/var/mobile/orot-secure.db: {"name":"synthetic"}')),
    quiet,
  );
  expect(diagnostic).toBe(
    'stage=assistant_settings_load step=storage-open code=STORAGE_OPEN_FAILED protection=available',
  );
});

test('an inherited object key in the message is not a code', () => {
  const diagnostic = classifyAppearanceLoadFailure(
    new AppearanceLoadError('storage-open', new Error('toString')),
    { interrupted: false, migrating: false },
  );
  expect(diagnostic).toBe(
    'stage=assistant_settings_load step=storage-open code=STORAGE_OPEN_FAILED protection=available',
  );
});

test('the recovery screen code names the storage open step and SQLite result', () => {
  const { noteStorageOpenOutcome } = require('../../storage/storageOpenStep');
  const { appearanceFailureCode } = require('../appearanceLoadDiagnostics');
  noteStorageOpenOutcome('migration');
  const code = appearanceFailureCode(
    open(
      new Error(
        '[op-sqlite] statement execution error: CHECK constraint failed: x',
      ),
    ),
    true,
  );
  expect(code).toMatch(
    /^storage-open\/migration\/MIGRATION_FAILED\/CONSTRAINT\/Error\/[0-9a-f]{8}$/,
  );
  expect(code).not.toContain('CHECK');
  // A settings read failure has no storage open step.
  expect(
    appearanceFailureCode(
      new AppearanceLoadError('settings-table', new Error('x')),
      false,
    ),
  ).toMatch(/^settings-table\/-\/SETTINGS_READ_FAILED\/-\/Error\/[0-9a-f]{8}$/);
});
