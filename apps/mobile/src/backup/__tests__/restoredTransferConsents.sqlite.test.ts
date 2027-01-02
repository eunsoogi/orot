import '../../../test-support/mocks/deviceKeychain';
import type { SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { withDatabasePath } from '../../../test-support/withMigratedDatabase';
import { privacyNoticeVersion } from '../../privacy/privacyNoticeVersion';
import {
  closeTransferPaths,
  names,
  openTransferPaths,
  paths,
  requestsFor,
  storeGrant,
} from '../../privacy/testSupport/overseasTransferPaths';
import { settingsConsentSlots } from '../../storage/settingsConsentStorage';
import { launchDatabase } from '../../storage/testSupport/launchedDatabaseFixture';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import {
  restoreFromBackup,
  type PlainBackupDatabase,
} from '../testSupport/plainSqliteBackup';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);
const { existsSync } = require('node:fs') as {
  existsSync(path: string): boolean;
};
const consentTables = [
  'unified_consent_choices',
  'inference_consent_receipts',
  'settings_inference_grants',
  'settings_joint_activation_receipts',
  'meal_menu_auto_analysis',
  'meal_record_sharing',
];
const digest = 'd'.repeat(64);
/** One row for each consent or standing instruction the tables can hold. */
const everyConsent = [
  `INSERT INTO unified_consent_choices VALUES (1, '${privacyNoticeVersion}', 1, 1)`,
  `INSERT INTO inference_consent_receipts VALUES ('${digest}')`,
  ...settingsConsentSlots.flatMap(slot =>
    ['model', 'public-web', 'medical-search'].flatMap(domain =>
      ['active', 'pending'].map(
        state =>
          `INSERT INTO settings_inference_grants VALUES ('${slot}-${domain}-${state}', '${slot}', '${domain}', '${state}', '{}')`,
      ),
    ),
  ),
  "INSERT INTO settings_joint_activation_receipts VALUES ('voice-model-active')",
  `INSERT INTO meal_menu_auto_analysis VALUES (1, 'on', '${digest}')`,
  'INSERT INTO meal_record_sharing VALUES (1, NULL)',
];

async function edit<T>(
  filename: string,
  work: (database: SqlDatabase) => Promise<T>,
) {
  const connection = openSqliteTestDatabase(filename);
  try {
    return await work(connection.database);
  } finally {
    connection.close();
  }
}
const contents = (filename: string) =>
  edit(filename, async database => {
    const { rows } = await database.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    );
    const all: Record<string, unknown> = {};
    for (const { name } of rows)
      all[String(name)] = (
        await database.execute(`SELECT * FROM "${String(name)}"`)
      ).rows;
    return all;
  });

/** The app's own tables with these rows, taken through a backup. */
const withBackup = (
  statements: readonly string[],
  run: (filename: string) => Promise<void>,
) =>
  withDatabasePath(true, async filename => {
    (await launchDatabase(filename)).close();
    await edit(filename, async database => {
      for (const statement of statements) await database.execute(statement);
    });
    await run(filename);
  });

test('a restore removes every stored transfer consent and leaves every other table as it was', async () => {
  await withBackup(everyConsent, async filename => {
    const before = await contents(filename);
    const { placed, report } = await restoreFromBackup(filename);
    expect(await contents(placed)).toEqual({
      ...before,
      // What an earlier version stored about the policy stays.
      unified_consent_choices: [
        {
          singleton: 1,
          notice_version: privacyNoticeVersion,
          privacy_policy: 1,
          overseas_transfer: 0,
        },
      ],
      inference_consent_receipts: [],
      settings_inference_grants: [],
      settings_joint_activation_receipts: [],
      meal_menu_auto_analysis: [
        { singleton: 1, state: 'off', granted_digest: null },
      ],
      meal_record_sharing: [],
    });
    expect(Object.keys(before).length).toBeGreaterThan(consentTables.length);
    expect(report.consentsRemoved).toBe(true);
  });
});
const switchOff = "INSERT INTO meal_menu_auto_analysis VALUES (1, 'off', NULL)";
test.each([
  ['nothing to remove', false, []],
  ['the policy row alone', false, [everyConsent[0]!.replace(', 1)', ', 0)')]],
  ['the overseas row', true, [everyConsent[0]!]],
  ['a photo consent', true, [everyConsent[1]!]],
  [
    'a voice call consent',
    true,
    everyConsent.filter(row => row.includes("'voice-responses-model-active'")),
  ],
])(
  'a backup with %s reports removed consents: %s',
  async (_, removed, rows) => {
    await withBackup([switchOff, ...rows], async filename => {
      const { report } = await restoreFromBackup(filename);
      expect(report.consentsRemoved).toBe(removed);
    });
  },
);

test('automatic analysis without a stored choice is on, so it is turned off and reported', async () => {
  await withBackup([], async filename => {
    const { placed, report } = await restoreFromBackup(filename);
    expect(report.consentsRemoved).toBe(true);
    expect((await contents(placed)).meal_menu_auto_analysis).toEqual([
      { singleton: 1, state: 'off', granted_digest: null },
    ]);
  });
});

test.each(consentTables)(
  'a backup without %s is restored without the other consents',
  async missing => {
    await withBackup(
      [...everyConsent, `DROP TABLE ${missing}`],
      async filename => {
        const { placed } = await restoreFromBackup(filename);
        const after = await contents(placed);
        expect(after.meal_menu_auto_analysis).toMatchObject([{ state: 'off' }]);
        for (const table of consentTables.slice(1, 4))
          expect(after[table] ?? []).toEqual([]);
        expect(after.unified_consent_choices ?? []).not.toContainEqual(
          expect.objectContaining({ overseas_transfer: 1 }),
        );
      },
    );
  },
);
test('a restore stopped at any statement places no database', async () => {
  await withBackup(everyConsent, async filename => {
    const directory = filename.slice(0, filename.lastIndexOf('/'));
    let stopAt = 0;
    const steps: string[] = [];
    const step = (name: string) => {
      steps.push(name);
      if (steps.length - 1 === stopAt)
        throw new Error('Synthetic interruption');
    };
    const stopping = (database: PlainBackupDatabase): PlainBackupDatabase => ({
      ...database,
      execute: async (sql, bindings) => {
        step(sql);
        return database.execute(sql, bindings);
      },
      copyEncryptedTo: async target => {
        step('copyEncryptedTo');
        await database.copyEncryptedTo(target);
      },
      transaction: work =>
        database.transaction(tx =>
          work({
            ...tx,
            execute: async (sql, bindings) => {
              step(sql);
              return tx.execute(sql, bindings);
            },
          }),
        ),
    });
    for (; ; stopAt += 1) {
      steps.length = 0;
      const stopped = await restoreFromBackup(filename, stopping).then(
        () => false,
        () => true,
      );
      if (!stopped) break;
      for (const file of ['placed.sqlite', 'restored.sqlite'])
        expect(existsSync(`${directory}/${file}`)).toBe(false);
    }
    // More than the copy alone: the removal was stopped at each statement too.
    expect(stopAt).toBeGreaterThan(consentTables.length * 2);
    expect(steps).toHaveLength(stopAt);
    expect(steps.slice(0, 2)).toEqual([
      'PRAGMA main.user_version',
      'copyEncryptedTo',
    ]);
    expect(steps.slice(-3)).toEqual([
      'PRAGMA cipher_integrity_check',
      'PRAGMA quick_check',
      'PRAGMA main.user_version',
    ]);
  });
});

test('after a restore no settings consent sends until it is given again', async () => {
  await withDatabasePath(true, async filename => {
    let selection = openTransferPaths(filename);
    try {
      await selection.choose(true);
      for (const [index, name] of names.entries())
        await storeGrant(paths[name]!, index + 1);
      for (const name of names)
        expect(await requestsFor(paths[name]!)).toBeGreaterThan(0);
      closeTransferPaths();

      selection = openTransferPaths((await restoreFromBackup(filename)).placed);
      expect(await unifiedConsentChoicesStore.read()).toMatchObject({
        overseasTransfer: false,
      });
      for (const name of names) expect(await requestsFor(paths[name]!)).toBe(0);
      await selection.choose(true);
      for (const name of names) expect(await requestsFor(paths[name]!)).toBe(0);
      for (const [index, name] of names.entries()) {
        await storeGrant(paths[name]!, index + 1);
        expect(await requestsFor(paths[name]!)).toBeGreaterThan(0);
      }
    } finally {
      closeTransferPaths();
    }
  });
});
