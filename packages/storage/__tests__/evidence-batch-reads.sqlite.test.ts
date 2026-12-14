import type { TranscriptEvidenceSegment } from '@orot/domain';
import { createRecordRepository, readDatabaseEvidenceRevision, runMigrations } from '../src';
import type { SqlDatabase, SqlValue } from '../src';
import {
  audioSourceRecord,
  createDatabase,
  evidenceSpan,
  sourceRecord,
} from './sourceEvidenceTestSupport';

function hashFor(index: number): `sha256:${string}` {
  return ('sha256:' + index.toString(16).padStart(64, '0')) as `sha256:${string}`;
}

function countingDatabase(inner: SqlDatabase): {
  database: SqlDatabase;
  resetCount: () => void;
  getCount: () => number;
} {
  let count = 0;
  const wrapExecute =
    (fn: SqlDatabase['execute']): SqlDatabase['execute'] =>
    async (query: string, parameters?: SqlValue[]) => {
      count += 1;
      return fn(query, parameters);
    };
  return {
    database: {
      execute: wrapExecute(inner.execute.bind(inner)),
      transaction: (op) =>
        inner.transaction((tx) => op({ ...tx, execute: wrapExecute(tx.execute.bind(tx)) })),
      closeAsync: inner.closeAsync?.bind(inner),
    },
    resetCount: () => {
      count = 0;
    },
    getCount: () => count,
  };
}

function transcriptFor(recordingSourceId: string, ordinal: number): TranscriptEvidenceSegment {
  const transcriptId = `${recordingSourceId}:segment:${ordinal}`;
  return {
    id: `${transcriptId}:r1`,
    transcriptId,
    recordingSourceId,
    segmentOrdinal: ordinal,
    revision: 1,
    text: `Synthetic segment ${ordinal} for ${recordingSourceId}`,
    language: 'en-US',
    recordingDurationMs: 4000,
    audioRange: { startMs: ordinal * 1000, endMs: (ordinal + 1) * 1000 },
    effectiveAt: '2026-10-05T10:00:00.000Z',
    recordedAt: '2026-10-05T10:01:00.000Z',
    ingestedAt: '2026-10-05T10:01:00.000Z',
    provenance: {
      origin: 'derived',
      sourceRecordIds: [recordingSourceId],
      source: {
        system: 'Apple Speech',
        sourceIdentifier: 'dictation_transcriber',
        sourceVersion: 'iOS 26.2',
      },
    },
    reviewState: { status: 'unreviewed' },
  };
}

describe('batched persisted evidence reads and revision tokens', () => {
  it('retrieves spans, transcripts, and stale artifacts in one query each and matches per-record reads', async () => {
    const raw = createDatabase();
    const counted = countingDatabase(raw);
    try {
      await runMigrations(counted.database);
      const repo = createRecordRepository(counted.database);
      const sourceIds: string[] = [];
      const audioIds: string[] = [];
      const transcriptIds: string[] = [];

      for (let i = 0; i < 60; i += 1) {
        const isAudio = i < 30;
        const id = isAudio
          ? `rec-${String(i).padStart(3, '0')}`
          : `doc-${String(i).padStart(3, '0')}`;
        const source = isAudio
          ? { ...audioSourceRecord(id), contentHash: hashFor(i + 1) }
          : sourceRecord(id, hashFor(i + 1), `Doc ${i}`);
        await repo.sourceRecords.create(source);
        sourceIds.push(id);
        await repo.evidenceSpans.create(
          evidenceSpan(`span-${id}`, id, { kind: 'text_range', startOffset: 0, endOffset: 10 }),
        );
        if (isAudio) {
          audioIds.push(id);
          const seg = transcriptFor(id, 0);
          transcriptIds.push(seg.transcriptId);
          await repo.transcripts.append([seg]);
          if (i < 10) {
            await repo.evidenceSpans.create({
              ...evidenceSpan(`derived-span-${id}`, id, {
                kind: 'audio_time_range',
                startMs: 0,
                endMs: 1000,
              }),
              provenance: { origin: 'derived', sourceRecordIds: [id, seg.id] },
            });
            await repo.transcripts.correct(seg.id, `Corrected ${id}`, '2026-10-05T10:02:00.000Z');
          }
        }
      }

      // Empty inputs execute zero SQL queries.
      counted.resetCount();
      expect(await repo.evidenceSpans.listForSourceRecords([])).toEqual([]);
      expect(await repo.transcripts.listForRecordings([])).toEqual([]);
      expect(await repo.transcripts.listStaleArtifactsForTranscripts([])).toEqual([]);
      expect(counted.getCount()).toBe(0);

      // Batched span read: 1 SQL query vs 60 per-source queries.
      counted.resetCount();
      const batchedSpans = await repo.evidenceSpans.listForSourceRecords(sourceIds);
      expect(counted.getCount()).toBe(1);
      const individualSpans = (
        await Promise.all(sourceIds.map((id) => repo.evidenceSpans.listForSourceRecord(id)))
      )
        .flat()
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      expect(batchedSpans).toEqual(individualSpans);

      // Batched transcript read: 1 SQL query vs 30 per-recording queries.
      counted.resetCount();
      const batchedTranscripts = await repo.transcripts.listForRecordings(audioIds);
      expect(counted.getCount()).toBe(1);
      const individualTranscripts = (
        await Promise.all(audioIds.map((id) => repo.transcripts.listForRecording(id)))
      ).flat();
      expect(batchedTranscripts).toEqual(individualTranscripts);

      // Batched stale artifact read: 1 SQL query vs 30 per-transcript queries.
      counted.resetCount();
      const batchedStale = await repo.transcripts.listStaleArtifactsForTranscripts(transcriptIds);
      expect(counted.getCount()).toBe(1);
      const individualStale = (
        await Promise.all(transcriptIds.map((id) => repo.transcripts.listStaleArtifacts(id)))
      ).flat();
      expect(batchedStale).toEqual(individualStale);
      expect(batchedStale).toHaveLength(10);
    } finally {
      await raw.closeAsync?.();
    }
  });

  it('advances database evidence revision on every mutation, raw SQL write, wipe, and DB rotation', async () => {
    const dbA = createDatabase();
    const dbB = createDatabase();
    try {
      await runMigrations(dbA);
      await runMigrations(dbB);
      const repoA = createRecordRepository(dbA);

      const rev0 = await readDatabaseEvidenceRevision(dbA);
      expect(await readDatabaseEvidenceRevision(dbA)).toBe(rev0);

      const audio = { ...audioSourceRecord('rec-rev'), contentHash: hashFor(900) };
      await repoA.sourceRecords.create(audio);
      const rev1 = await readDatabaseEvidenceRevision(dbA);
      expect(rev1).not.toBe(rev0);

      const seg = transcriptFor(audio.id, 0);
      await repoA.transcripts.append([seg]);
      const rev2 = await readDatabaseEvidenceRevision(dbA);
      expect(rev2).not.toBe(rev1);

      await repoA.transcripts.correct(seg.id, 'Updated text', '2026-10-05T10:03:00.000Z');
      const rev3 = await readDatabaseEvidenceRevision(dbA);
      expect(rev3).not.toBe(rev2);

      // Direct SQL write bypassing the repository still advances total_changes().
      await dbA.execute('DELETE FROM transcript_artifact_staleness');
      await dbA.execute(
        "INSERT INTO health_observations (id, effective_at, recorded_at, ingested_at, payload_json) VALUES ('raw-obs', '2026-10-05T10:00:00Z', NULL, '2026-10-05T10:00:00Z', '{}')",
      );
      const rev4 = await readDatabaseEvidenceRevision(dbA);
      expect(rev4).not.toBe(rev3);

      await dbA.execute("DELETE FROM health_observations WHERE id = 'raw-obs'");
      const rev5 = await readDatabaseEvidenceRevision(dbA);
      expect(rev5).not.toBe(rev4);

      await repoA.deleteAllLocalData();
      const rev6 = await readDatabaseEvidenceRevision(dbA);
      expect(rev6).not.toBe(rev5);

      // Rotated database handle produces a distinct revision namespace.
      const revB = await readDatabaseEvidenceRevision(dbB);
      expect(revB).not.toBe(rev0);
      expect(revB).not.toBe(rev6);
    } finally {
      await dbA.closeAsync?.();
      await dbB.closeAsync?.();
    }
  });
});
