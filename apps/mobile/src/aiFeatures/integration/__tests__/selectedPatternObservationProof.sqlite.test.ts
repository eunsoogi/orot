import { sourcesOpen } from '../testSupport/sourcesOpen';
import { chunkStructuredRecord } from '@orot/rag';
import { createRecordRepository } from '@orot/storage';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { buildSelectedPatternRegistry } from '../selectedPatternObservationRegistry';
import { independentReadMutation } from '../../../storage/protectedReadEpoch';
import {
  prepareReportDatabase,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';

test.each(['changed metadata', 'removed', 'cancelled'] as const)(
  'opening a selected observation compares the full record every time (%s)',
  async condition => {
    const f = openFinalSaveSqlite(true);
    try {
      await prepareReportDatabase(f.database);
      const records = createRecordRepository(f.database);
      const first = { ...reportObservation, id: 'synthetic-fused-member-one' };
      const second = { ...reportObservation, id: 'synthetic-fused-member-two' };
      for (const sample of [first, second])
        await records.put('health_observation', sample);
      const controller = new AbortController();
      const evidence = await buildSelectedPatternRegistry(
        f.database,
        [first, second].map(record => ({
          kind: 'health_observation',
          record,
        })),
        { signal: controller.signal, isCurrent: () => true },
      );
      if (!evidence) throw new Error('Expected selected original records');
      const references = [...evidence.references.values()];
      const proof = () =>
        sourcesOpen(evidence.registry, references, controller.signal);
      await expect(proof()).resolves.toBe(true);
      f.hooks.afterStatement = sql => {
        if (
          condition === 'cancelled' &&
          sql.includes('FROM health_observations')
        )
          controller.abort();
      };
      if (condition === 'changed metadata') {
        // ingestedAt is not in a chunk: only the full record proof detects this.
        const changed = {
          ...first,
          ingestedAt: new Date(
            Date.parse(first.ingestedAt) + 60_000,
          ).toISOString(),
        };
        expect(chunkStructuredRecord('health_observation', changed)).toEqual(
          chunkStructuredRecord('health_observation', first),
        );
        await records.put('health_observation', changed);
      } else if (condition === 'removed') {
        await records.delete('health_observation', first.id);
      }
      await expect(proof()).resolves.toBe(false);
      // The other record is unchanged and still opens.
      f.hooks.afterStatement = undefined;
      if (condition !== 'cancelled') {
        expect(
          await sourcesOpen(
            evidence.registry,
            [references[1]!],
            controller.signal,
          ),
        ).toBe(true);
      }
    } finally {
      f.close();
    }
  },
);

test.each([
  'deletion after the first read',
  'edit after the first read',
] as const)(
  'a selected record does not open as it was cited after a %s',
  async edge => {
    const f = openFinalSaveSqlite(true);
    let mutation: Promise<unknown> | undefined;
    try {
      await prepareReportDatabase(f.database);
      const owner = createRecordRepository(f.database);
      const first = { ...reportObservation, id: 'selected-proof-first' };
      const second = {
        ...reportObservation,
        id: 'selected-proof-second',
        provenance: {
          ...reportObservation.provenance,
          sourceRecordIds:
            edge === 'edit after the first read' ? [first.id] : [],
        },
      };
      for (const row of [first, second])
        await owner.put('health_observation', row);
      const signal = new AbortController().signal;
      const evidence = await buildSelectedPatternRegistry(
        f.database,
        [first, second].map(record => ({ kind: 'health_observation', record })),
        { signal, isCurrent: () => true },
      );
      if (!evidence) throw Error('Missing selected receipt');
      const a = evidence.references.get(first.id)!;
      const b = evidence.references.get(second.id)!;
      const selected = edge === 'deletion after the first read' ? [a, b] : [b];
      // Without the write in between, the same check accepts the evidence.
      await expect(
        sourcesOpen(evidence.registry, selected, signal),
      ).resolves.toBe(true);
      const originalRevision = independentReadMutation(f.database);
      f.hooks.afterStatement = sql => {
        if (mutation || !sql.includes('FROM health_observations')) return;
        if (edge === 'deletion after the first read') {
          mutation = owner.delete('health_observation', second.id);
        } else {
          const revision = new Date(
            Date.parse(second.ingestedAt) + 60000,
          ).toISOString();
          const edited = { ...second, ingestedAt: revision };
          expect(chunkStructuredRecord('health_observation', edited)).toEqual(
            chunkStructuredRecord('health_observation', second),
          );
          mutation = owner.put('health_observation', edited);
        }
      };
      const accepted = await sourcesOpen(evidence.registry, selected, signal);
      expect(mutation).toBeDefined();
      await mutation;
      expect(independentReadMutation(f.database)).not.toBe(originalRevision);
      expect(accepted).toBe(false);
      f.hooks.afterStatement = undefined;
      await expect(sourcesOpen(evidence.registry, [a], signal)).resolves.toBe(
        true,
      );
    } finally {
      await mutation?.catch(() => undefined);
      f.close();
    }
  },
);
