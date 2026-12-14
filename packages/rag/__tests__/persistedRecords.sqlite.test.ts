import type { HealthObservation, SourceRecord } from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { buildPersistedEvidenceChunks } from '../src/persistedRecords';
import {
  createCountedSqliteDatabase,
  legacyPerRecordReader,
  seedMultiHundredDataset,
} from './persistedRecordsSqliteFixtures';

describe('buildPersistedEvidenceChunks SQLite batching and incremental cache', () => {
  it('matches legacy output exactly while cutting SQL queries from O(N) to a constant bound', async () => {
    const sqlite = createCountedSqliteDatabase();
    try {
      await runMigrations(sqlite.database);
      const repo = createRecordRepository(sqlite.database);
      await seedMultiHundredDataset(repo);

      // Baseline legacy N+1 execution.
      sqlite.resetQueryCount();
      const legacyChunks = await buildPersistedEvidenceChunks(legacyPerRecordReader(repo));
      const legacyQueries = sqlite.getQueryCount();
      expect(legacyQueries).toBeGreaterThan(300);

      // Cold batched execution: constant query count (<= 12) and identical output/ordering.
      sqlite.resetQueryCount();
      const coldChunks = await buildPersistedEvidenceChunks(repo);
      const coldQueries = sqlite.getQueryCount();
      expect(coldQueries).toBeLessThanOrEqual(12);
      expect(coldChunks).toEqual(legacyChunks);

      // Warm cached execution: single O(1) revision check and identical output.
      sqlite.resetQueryCount();
      const warmChunks = await buildPersistedEvidenceChunks(repo);
      expect(sqlite.getQueryCount()).toBe(1);
      expect(warmChunks).toEqual(legacyChunks);

      // Mutating a returned array must not corrupt the cached snapshot.
      warmChunks.pop();
      const afterPop = await buildPersistedEvidenceChunks(repo);
      expect(afterPop).toHaveLength(legacyChunks.length);
    } finally {
      await sqlite.database.closeAsync?.();
    }
  });

  it('invalidates immediately on edits, transcript revisions, stale artifacts, deletion fences, raw SQL deletes, wipes, and DB rotation', async () => {
    const sqliteA = createCountedSqliteDatabase();
    const sqliteB = createCountedSqliteDatabase();
    try {
      await runMigrations(sqliteA.database);
      await runMigrations(sqliteB.database);
      const repoA = createRecordRepository(sqliteA.database);
      const repoB = createRecordRepository(sqliteB.database);
      await seedMultiHundredDataset(repoA);

      const initial = await buildPersistedEvidenceChunks(repoA);
      const untouchedBefore = initial.find((c) => c.metadata.evidenceId === 'obs-src-100');
      expect(untouchedBefore).toBeDefined();

      // 1. Structured record edit reflects immediately while unchanged chunks are reused.
      const editedObs = (await repoA.get('health_observation', 'obs-src-000'))!;
      await repoA.put('health_observation', {
        ...editedObs,
        value: { kind: 'quantity', amount: 99.5, unit: 'kg' },
      });
      const afterEdit = await buildPersistedEvidenceChunks(repoA);
      expect(afterEdit.find((c) => c.metadata.evidenceId === 'obs-src-000')?.text).toContain(
        '99.5',
      );
      expect(afterEdit.find((c) => c.metadata.evidenceId === 'obs-src-100')).toBe(untouchedBefore);
      expect(afterEdit).toEqual(await buildPersistedEvidenceChunks(legacyPerRecordReader(repoA)));

      // 2. Medical document title edit updates its span chunk immediately.
      const docSource = (await repoA.sourceRecords.get('src-060')) as SourceRecord & {
        contentHash: `sha256:${string}`;
      };
      await repoA.sourceRecords.update({ ...docSource, title: 'Renamed Lab Report' });
      const afterDocEdit = await buildPersistedEvidenceChunks(repoA);
      expect(afterDocEdit.find((c) => c.metadata.evidenceId === 'span-src-060')?.text).toContain(
        'Renamed Lab Report',
      );

      // 3. New transcript revision + derived stale artifact invalidation.
      const derivedObs: HealthObservation = {
        ...editedObs,
        id: 'obs-derived-from-rec-020',
        provenance: { origin: 'derived', sourceRecordIds: ['src-020', 'src-020:seg:0:r1'] },
      };
      await repoA.put('health_observation', derivedObs);
      expect(
        (await buildPersistedEvidenceChunks(repoA)).some(
          (c) => c.metadata.evidenceId === derivedObs.id,
        ),
      ).toBe(true);
      await repoA.transcripts.correct(
        'src-020:seg:0:r1',
        'Newly corrected audio text',
        '2026-06-01T09:00:00.000Z',
      );
      const afterCorrection = await buildPersistedEvidenceChunks(repoA);
      expect(afterCorrection.some((c) => c.metadata.evidenceId === 'src-020:seg:0:r1')).toBe(false);
      expect(afterCorrection.some((c) => c.metadata.evidenceId === derivedObs.id)).toBe(false);
      expect(
        afterCorrection.find((c) => c.metadata.transcriptRevision?.transcriptId === 'src-020:seg:0')
          ?.text,
      ).toBe('Newly corrected audio text');

      // 4. Source deletion fence removes source, spans, and transcripts with zero leakage.
      expect(await repoA.sourceRecords.delete('src-020')).toBe(true);
      const afterDelete = await buildPersistedEvidenceChunks(repoA);
      expect(afterDelete.some((c) => c.metadata.sourceId === 'src-020')).toBe(false);

      // 5. Direct SQL deletion bypassing repository invalidates via total_changes().
      await sqliteA.database.execute('DELETE FROM health_observations WHERE id = ?', [
        'obs-src-100',
      ]);
      const afterRawDelete = await buildPersistedEvidenceChunks(repoA);
      expect(afterRawDelete.some((c) => c.metadata.evidenceId === 'obs-src-100')).toBe(false);

      // 6. Local data wipe clears everything immediately.
      await repoA.deleteAllLocalData();
      expect(await buildPersistedEvidenceChunks(repoA)).toEqual([]);

      // 7. Database rotation isolates caches completely across handles.
      expect(await buildPersistedEvidenceChunks(repoB)).toEqual([]);
    } finally {
      await sqliteA.database.closeAsync?.();
      await sqliteB.database.closeAsync?.();
    }
  });
});
