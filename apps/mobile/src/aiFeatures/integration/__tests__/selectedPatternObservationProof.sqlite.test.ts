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
  'the same-proof selected observation reuse rechecks the full record on every operation (%s)',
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
        evidence.registry.revalidateEvidence(references, controller.signal);
      const initialReads: string[] = [];
      f.hooks.beforeStatement = sql => {
        if (sql.includes('FROM health_observations')) initialReads.push(sql);
      };
      await expect(proof()).resolves.toBe(true);
      expect(initialReads).toHaveLength(1);
      expect(initialReads[0]).toContain('admitted AS MATERIALIZED');
      f.hooks.beforeStatement = undefined;
      let batches = 0;
      f.hooks.afterStatement = sql => {
        if (sql.includes('admitted AS MATERIALIZED')) {
          batches++;
          if (condition === 'cancelled') controller.abort();
        }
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
      expect(batches).toBe(1);
      // Evidence state was not reused by a new operation or generation.
      f.hooks.afterStatement = undefined;
      if (condition !== 'cancelled') {
        expect(
          await evidence.registry.revalidateEvidence(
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
  'canonical deletion during batch',
  'canonical edit after last cached member',
] as const)(
  'the same selected certificate retires before returning when there is a %s',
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
            edge === 'canonical edit after last cached member'
              ? [first.id]
              : [],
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
      const selected =
        edge === 'canonical deletion during batch' ? [a, b] : [b];
      // Without the write in between, the same check accepts the evidence.
      await expect(
        evidence.registry.revalidateEvidence(selected, signal),
      ).resolves.toBe(true);
      const originalRevision = independentReadMutation(f.database);
      let readsBeforeWrite = 0;
      f.hooks.afterStatement = sql => {
        if (mutation) return;
        if (sql.includes('FROM health_observations')) readsBeforeWrite++;
        if (
          edge === 'canonical deletion during batch' &&
          sql.includes('admitted AS MATERIALIZED')
        ) {
          mutation = owner.delete('health_observation', second.id);
        }
        // Selected B read and chunk already happened. Its linked A is checked
        // separately using the existing repository, whose row remains unchanged.
        if (
          edge === 'canonical edit after last cached member' &&
          /FROM health_observations WHERE id = \? .*ORDER BY id/s.test(sql)
        ) {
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
      const accepted = await evidence.registry.revalidateEvidence(
        selected,
        signal,
      );
      expect(mutation).toBeDefined();
      // The edit comes after the selected record and its linked record were read.
      expect(readsBeforeWrite).toBe(
        edge === 'canonical deletion during batch' ? 1 : 2,
      );
      await mutation;
      expect(independentReadMutation(f.database)).not.toBe(originalRevision);
      expect(accepted).toBe(false);
      f.hooks.afterStatement = undefined;
      await expect(
        evidence.registry.revalidateEvidence([a], signal),
      ).resolves.toBe(true);
    } finally {
      await mutation?.catch(() => undefined);
      f.close();
    }
  },
);
