import '../../../test-support/mocks/deviceKeychain';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { backUpAndRestore } from '../../backup/testSupport/plainSqliteBackup';
import { setup } from '../testSupport/conversationHistoryDisplayFixture';
import { launchDatabase } from '../testSupport/launchedDatabaseFixture';
import {
  captureMeasurementPeriodSource,
  makeMeasurementObservation as obs,
} from '../testSupport/measurementPeriodFixture';
import {
  closedPeriodOwners,
  savePeriodInEveryOwner,
  setupPeriodOwners,
} from '../testSupport/measurementPeriodOwnersFixture';

const topicTables = [
  'conversation_artifact_periods',
  'conversation_voice_delivery_periods',
  'research_artifact_periods',
  'saved_memory_periods',
  'symptom_summary_periods',
  'visit_question_periods',
];
const closedByEdit = [
  'generated_conversation',
  'generated_research',
  'generated_summary',
  'reviewed_memory',
  'voice_delivery',
];
const named = obs('named-1', 'Γ-GTP', 42, 'U/L');
const other = obs('mass-1', 'body_mass', 65, 'kg');

/** A backup copies the database file, so stored names arrive unchanged.
 * `earlier` saves the results as the released app did: one topic for every
 * measurement and triggers that know no kinds. */
async function writeBackupSource(path: string, earlier: boolean) {
  const f = await setup(path);
  try {
    await f.db.execute('DELETE FROM health_observations');
    await f.repository.put('health_observation', named);
    await setupPeriodOwners(f);
    const source = await captureMeasurementPeriodSource(f);
    await savePeriodInEveryOwner(
      f,
      earlier ? { ...source, measurementKinds: undefined } : source,
    );
    await f.repository.put('health_observation', other);
    if (!earlier) return;
    const { rows } = await f.db.execute(
      "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%measurement:%'",
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const { name, sql } of rows) {
      await f.db.execute(`DROP TRIGGER ${String(name)}`);
      await f.db.execute(
        String(sql).replaceAll('measurement:', 'earlier-build:'),
      );
    }
  } finally {
    f.close();
  }
}

async function closedAfterRestore(
  earlier: boolean,
  record: typeof named,
  change: 'edited' | 'deleted',
) {
  const dir = mkdtempSync(join(tmpdir(), 'orot-restored-names-'));
  try {
    const path = join(dir, 'synthetic.db');
    await writeBackupSource(path, earlier);
    const f = await launchDatabase(await backUpAndRestore(path));
    try {
      const { rows } = await f.db.execute(
        topicTables.map(name => `SELECT topic FROM ${name}`).join(' UNION '),
      );
      // Startup keeps the stored topic; it does not rewrite earlier rows.
      expect(rows).toEqual([
        {
          topic: earlier
            ? 'measurements'
            : expect.stringMatching(/^measurement:.-gtp$/u),
        },
      ]);
      expect(await closedPeriodOwners(f)).toEqual([]);
      if (change === 'edited')
        await f.repository.put('health_observation', {
          ...record,
          value: { ...record.value, amount: 55 },
        });
      else await f.repository.delete('health_observation', record.id);
      return await closedPeriodOwners(f);
    } finally {
      f.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.each([
  ['saved per kind', false],
  ['saved by an earlier release', true],
] as const)('a restored result %s', (_label, earlier) => {
  test('closes when its measurement is edited', async () => {
    expect(await closedAfterRestore(earlier, named, 'edited')).toEqual(
      closedByEdit,
    );
  });

  test('closes when its measurement is deleted', async () => {
    expect(await closedAfterRestore(earlier, named, 'deleted')).toEqual(
      [...closedByEdit, 'visit_question'].sort(),
    );
  });

  // An earlier row does not say which kinds it used, so any kind closes it.
  test('handles an edit of a kind it did not use', async () => {
    expect(await closedAfterRestore(earlier, other, 'edited')).toEqual(
      earlier ? closedByEdit : [],
    );
  });
});
