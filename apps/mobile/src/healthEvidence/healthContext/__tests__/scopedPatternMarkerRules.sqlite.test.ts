import {
  fixture,
  check,
} from '../../../storage/testSupport/scopedMutationWitnessFixture';
import { recordMarkedDeleted } from '@orot/storage';
import { scopedRecordMarkerPredicates } from '../scopedRecordMarkerPredicates';
import {
  composeScopedMutationRules,
  scopedRowPredicate,
} from '../scopedMutationSql';
import {
  prepareScopedPatternMarkers,
  armPatternRuleTest,
} from '../testSupport/scopedPatternRuleTestFixture';

const id = 'synthetic-inside';
const table = 'source_deletion_tombstones';
const visibleSql = `SELECT r.id FROM health_observations r WHERE r.id=? AND NOT (${recordMarkedDeleted('r.id', "'health_observation'")}) AND NOT EXISTS (SELECT 1 FROM transcript_artifact_staleness stale WHERE stale.artifact_kind='health_observation' AND stale.artifact_id=r.id)`;
const scope = scopedRowPredicate({
  table: 'health_observations',
  recordKind: 'health_observation',
  parameters: [id],
  query: rowSource => 'SELECT 1 FROM ' + rowSource + ' r WHERE r.id=?',
});

test.each([
  'other kind update',
  'other second kind ABA',
  'last other ABA',
  'target kind ABA',
  'source switch',
  'stale metadata update',
  'last stale ABA',
  'second stale ABA',
  'hidden by base stale ABA',
  'hidden by stale base ABA',
  'two marks remove one',
  'two marks remove both',
  'typed while independently hidden',
] as const)('actual stock marker visibility %s', async mode => {
  const f = await fixture();
  try {
    await prepareScopedPatternMarkers(f.database);
    const mark = async (source: string, kind: string) =>
      f.database.execute('INSERT INTO typed_deletion_markers VALUES (?,?,?)', [
        table,
        source,
        kind,
      ]);
    const stale = async (segment: string) =>
      f.database.execute(
        'INSERT INTO transcript_artifact_staleness VALUES (?,?,?,?,?,?)',
        ['transcript', 'health_observation', id, 'v1', segment, '2035-01-01'],
      );
    if (
      mode.startsWith('stale') ||
      mode === 'last stale ABA' ||
      mode === 'second stale ABA' ||
      mode === 'hidden by stale base ABA'
    )
      await stale('v2');
    else if (
      mode === 'hidden by base stale ABA' ||
      mode.startsWith('two marks')
    ) {
      await f.database.execute(
        'INSERT INTO source_deletion_tombstones VALUES (?)',
        [id],
      );
      if (mode.startsWith('two marks')) await stale('v2');
    } else {
      await f.database.execute(
        'INSERT INTO source_deletion_tombstones VALUES (?)',
        [id],
      );
      await mark(id, 'symptom_entry');
      if (mode === 'typed while independently hidden')
        await f.database.execute(
          'INSERT INTO agent_memory_removed_sources VALUES (?)',
          [id],
        );
      if (mode === 'source switch')
        await f.database.execute(
          "INSERT INTO source_deletion_tombstones VALUES ('synthetic-outside')",
        );
    }
    const visible = async () =>
      (await f.database.execute(visibleSql, [id])).rows.length === 1;
    const first = await visible();
    const a = await armPatternRuleTest(
      f.database,
      composeScopedMutationRules([
        scope,
        ...scopedRecordMarkerPredicates([scope]),
      ]),
    );
    if (mode === 'other kind update')
      await f.database.execute(
        "UPDATE typed_deletion_markers SET kind='medication_definition' WHERE source_id=?",
        [id],
      );
    if (mode === 'other second kind ABA') {
      await mark(id, 'medication_definition');
      await f.database.execute(
        "DELETE FROM typed_deletion_markers WHERE source_id=? AND kind='medication_definition'",
        [id],
      );
    }
    if (mode === 'last other ABA') {
      await f.database.execute(
        'DELETE FROM typed_deletion_markers WHERE source_id=?',
        [id],
      );
      expect(await visible()).toBe(false);
      await mark(id, 'symptom_entry');
    }
    if (mode === 'target kind ABA') {
      await mark(id, 'health_observation');
      expect(await visible()).toBe(false);
      await f.database.execute(
        "DELETE FROM typed_deletion_markers WHERE source_id=? AND kind='health_observation'",
        [id],
      );
    }
    if (mode === 'source switch') {
      await f.database.execute(
        "UPDATE typed_deletion_markers SET source_id='synthetic-outside' WHERE source_id=?",
        [id],
      );
      expect(await visible()).toBe(false);
    }
    if (mode === 'stale metadata update')
      await f.database.execute(
        "UPDATE transcript_artifact_staleness SET current_segment_id='v3' WHERE artifact_id=?",
        [id],
      );
    if (mode === 'last stale ABA') {
      await f.database.execute(
        'DELETE FROM transcript_artifact_staleness WHERE artifact_id=?',
        [id],
      );
      expect(await visible()).toBe(true);
      await stale('v2');
    }
    if (mode === 'second stale ABA') {
      await stale('v3');
      await f.database.execute(
        "DELETE FROM transcript_artifact_staleness WHERE artifact_id=? AND current_segment_id='v3'",
        [id],
      );
    }
    if (mode === 'hidden by base stale ABA') {
      await stale('v2');
      expect(await visible()).toBe(false);
      await f.database.execute(
        'DELETE FROM transcript_artifact_staleness WHERE artifact_id=?',
        [id],
      );
    }
    if (mode === 'hidden by stale base ABA') {
      await f.database.execute(
        'INSERT INTO source_deletion_tombstones VALUES (?)',
        [id],
      );
      expect(await visible()).toBe(false);
      await f.database.execute(
        'DELETE FROM source_deletion_tombstones WHERE source_id=?',
        [id],
      );
    }
    if (mode.startsWith('two marks')) {
      await f.database.execute(
        'DELETE FROM source_deletion_tombstones WHERE source_id=?',
        [id],
      );
      expect(await visible()).toBe(false);
      if (mode === 'two marks remove both') {
        await f.database.execute(
          'DELETE FROM transcript_artifact_staleness WHERE artifact_id=?',
          [id],
        );
        expect(await visible()).toBe(true);
        await stale('v2');
      }
      await f.database.execute(
        'INSERT INTO source_deletion_tombstones VALUES (?)',
        [id],
      );
    }
    if (mode === 'typed while independently hidden') {
      await f.database.execute(
        "UPDATE typed_deletion_markers SET kind='health_observation' WHERE source_id=?",
        [id],
      );
      expect(await visible()).toBe(false);
      await f.database.execute(
        "UPDATE typed_deletion_markers SET kind='symptom_entry' WHERE source_id=?",
        [id],
      );
    }
    if (mode !== 'source switch') expect(await visible()).toBe(first);
    const unchanged = [
      'other kind update',
      'other second kind ABA',
      'stale metadata update',
      'second stale ABA',
      'hidden by base stale ABA',
      'hidden by stale base ABA',
      'two marks remove one',
      'typed while independently hidden',
    ].includes(mode);
    expect(await check(a, f.database)).toBe(unchanged ? 'current' : 'changed');
    await a.witness.dispose();
  } finally {
    f.close();
  }
});
