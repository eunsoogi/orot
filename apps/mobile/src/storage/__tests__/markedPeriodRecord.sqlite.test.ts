import {
  markedPeriodRecord,
  markerPeriodContributorMatches,
} from '../markerPeriodContributors';
import { periodRemovalIndexDefinitions } from '../periodRemovalIndexes';
import { fixture } from '../testSupport/periodMarkerAffinityFixture';

const table = 'health_observations';
const kind = 'health_observation';

test.each(['source_deletion_tombstones', 'agent_memory_removed_sources'])(
  'the short condition finds the same records as the long one: %s',
  async markerTable => {
    const f = await fixture(table);
    try {
      await f.segment('seg-a', 'root-a', 'family-a');
      await f.segment('seg-b', 'root-b', 'family-b');
      await f.segment('42', 'root-a', 75);
      const shapes: Record<string, unknown> = {
        ...{ segment: ['seg-a'], family: ['family-a'], number: [42] },
        ...{ text: ['42'], scalar: 'seg-a', object: { x: 'family-a' } },
        ...{ multi: ['seg-b', 'family-a'], other: ['family-b'] },
        ...{ missing: undefined, empty: [], none: null, direct: [] },
        ...{ typed: [], mistyped: [], linked: ['typed', 'mistyped'] },
      };
      for (const [id, shape] of Object.entries(shapes)) await f.put(id, shape);
      for (const { sql } of periodRemovalIndexDefinitions(table))
        await f.database.execute(sql);
      for (const [id, of] of [
        ['typed', kind],
        ['mistyped', 'symptom_entry'],
      ] as const)
        await f.database.execute(
          'INSERT INTO typed_deletion_markers VALUES (?, ?, ?)',
          [markerTable, id, of],
        );
      const found: Record<string, unknown[]> = {};
      for (const marker of [
        ...['root-a', 'root-b', 'seg-a', 'family-a', '42', '75', 'ROOT-A'],
        ...['direct', 'typed', 'mistyped', 'absent'],
      ]) {
        const [short, long, plain] = await Promise.all(
          (
            [
              [markedPeriodRecord, true],
              [markerPeriodContributorMatches, true],
              [markedPeriodRecord, false],
            ] as const
          ).map(async ([condition, indexed]) =>
            (
              await f.database.execute(
                `SELECT known.id FROM ${table} known WHERE ${condition(
                  ...([table, '?1', markerTable, kind] as const),
                  ...(['h.id = known.id', indexed] as const),
                )} ORDER BY known.id`,
                [marker],
              )
            ).rows.map(row => row.id),
          ),
        );
        expect(short).toEqual(long);
        expect(short).toEqual(plain);
        found[marker] = short!;
      }
      expect(found).toMatchObject({
        ...{ direct: ['direct'], typed: ['linked', 'typed'], absent: [] },
        mistyped: ['linked'],
      });
      expect(found['root-a']).toEqual(
        expect.arrayContaining(['family', 'multi', 'object', 'segment']),
      );
    } finally {
      f.close();
    }
  },
);
