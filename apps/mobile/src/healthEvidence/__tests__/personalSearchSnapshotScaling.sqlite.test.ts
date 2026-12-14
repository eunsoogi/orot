import { createRecordRepository, runMigrations } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadFeatureEvidenceSnapshot } from '../../aiFeatures/integration/featureEvidenceSnapshot';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { findEvidenceIdentifiers } from '../evidenceIdentifierSearch';
import { createLocalEvidenceData } from '../localEvidenceData';
import { readRankedEvidencePage } from '../rankedEvidencePages';

const now = '2026-12-14T12:00:00.000Z';

async function seedMultiTableCorpus(
  database: ReturnType<typeof guardedNativeDatabase>,
  observationCount: number,
  doseCount: number,
) {
  const concepts = [
    ['heartRate', 'heart_rate', 'bpm', 72],
    ['steps', 'step_count', 'count', 4500],
    ['workouts', 'workout', 'min', 30],
    ['sleep', 'sleep', 'min', 420],
    ['bloodPressure', 'blood_pressure', 'mmHg', 120],
  ] as const;
  await database.transaction(async tx => {
    const obsRows: string[] = [];
    for (let i = 0; i < observationCount; i++) {
      const [feat, concept, unit, val] = concepts[i % concepts.length]!;
      const prefix = i < 4 ? 'manual' : `healthkit:${feat}`;
      const id = `${prefix}:00000000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`;
      const ts = new Date(Date.UTC(2024, 0) + i * 3600_000).toISOString();
      const payload = JSON.stringify({
        id,
        observationKind: 'measurement',
        concept: i < 3 ? 'rare_marker_concept' : concept,
        effectiveAt: ts,
        ingestedAt: now,
        value: { kind: 'quantity', amount: val + (i % 15), unit },
        provenance: { origin: 'imported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
      });
      obsRows.push(JSON.stringify([id, ts, null, now, payload]));
      if (obsRows.length === 500 || i === observationCount - 1) {
        await tx.execute(
          `INSERT INTO health_observations (id, effective_at, recorded_at, ingested_at, payload_json)
           SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'),
                  json_extract(value, '$[2]'), json_extract(value, '$[3]'),
                  json_extract(value, '$[4]') FROM json_each(?)`,
          [`[${obsRows.join(',')}]`],
        );
        obsRows.length = 0;
      }
    }
    const doseRows: string[] = [];
    for (let i = 0; i < doseCount; i++) {
      const id =
        i < 4
          ? `manual-dose-${i.toString().padStart(4, '0')}`
          : `healthkit:medicationDose:00000000-0000-4000-9000-${i.toString(16).padStart(12, '0')}`;
      const ts = new Date(Date.UTC(2024, 0) + i * 12 * 3600_000).toISOString();
      const payload = JSON.stringify({
        id,
        eventKind: 'observed',
        medicationDefinitionId: 'healthkit:medicationDef:synthetic-1',
        observationStatus: 'taken',
        effectiveAt: ts,
        ingestedAt: now,
        provenance: { origin: 'imported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
      });
      doseRows.push(JSON.stringify([id, ts, null, now, payload]));
      if (doseRows.length === 500 || i === doseCount - 1) {
        await tx.execute(
          `INSERT INTO dose_events (id, effective_at, recorded_at, ingested_at, payload_json)
           SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'),
                  json_extract(value, '$[2]'), json_extract(value, '$[3]'),
                  json_extract(value, '$[4]') FROM json_each(?)`,
          [`[${doseRows.join(',')}]`],
        );
        doseRows.length = 0;
      }
    }
  });
}

test('pruned observation ranking preserves full, partial, and zero-match page order and cursors', async () => {
  const fixture = openOpSqliteFileQueue();
  const database = guardedNativeDatabase(fixture.database);
  try {
    await runMigrations(database);
    await seedMultiTableCorpus(database, 200, 0);

    // 1. Full positive match (>= limit + 1): all returned rows must match blood_pressure.
    const fullMatch = await readRankedEvidencePage(
      database,
      'health_observation',
      'blood_pressure',
      { limit: 8 },
    );
    expect(fullMatch.records).toHaveLength(8);
    expect(fullMatch.nextCursor?.score).toBeGreaterThan(0);
    for (const entry of fullMatch.records) {
      expect(entry.kind).toBe('health_observation');
      if (entry.kind === 'health_observation') {
        expect(entry.record.concept).toBe('blood_pressure');
      }
    }

    // 2. Partial match (< limit + 1): 3 rare_marker_concept rows precede zero-score diversity fallback.
    const partialMatch = await readRankedEvidencePage(
      database,
      'health_observation',
      'rare_marker_concept',
      { limit: 8 },
    );
    expect(partialMatch.records).toHaveLength(8);
    expect(
      partialMatch.records
        .slice(0, 3)
        .map(entry =>
          entry.kind === 'health_observation' ? entry.record.concept : '',
        ),
    ).toEqual([
      'rare_marker_concept',
      'rare_marker_concept',
      'rare_marker_concept',
    ]);
    const fallbackConcepts = new Set(
      partialMatch.records
        .slice(3)
        .map(entry =>
          entry.kind === 'health_observation' ? entry.record.concept : '',
        ),
    );
    expect(fallbackConcepts.size).toBeGreaterThanOrEqual(4);
    expect(partialMatch.nextCursor?.score).toBe(0);

    // 3. Zero match: falls back to diversity-ranked zero-score rows identical to an empty query.
    const zeroMatch = await readRankedEvidencePage(
      database,
      'health_observation',
      'unmatched_synthetic_token_xyz',
      { limit: 8 },
    );
    const emptyQuery = await readRankedEvidencePage(
      database,
      'health_observation',
      '',
      { limit: 8 },
    );
    expect(zeroMatch.records.map(entry => entry.record.id)).toEqual(
      emptyQuery.records.map(entry => entry.record.id),
    );
    expect(zeroMatch.nextCursor).toEqual(emptyQuery.nextCursor);
  } finally {
    await fixture.close();
  }
}, 30_000);

test('sparse instr-jump identifier search covers multi-table corpora and preserves snapshot redaction', async () => {
  const fixture = openOpSqliteFileQueue();
  const database = guardedNativeDatabase(fixture.database);
  try {
    await runMigrations(database);
    await seedMultiTableCorpus(database, 1_500, 1_500);

    const obsId =
      'healthkit:bloodPressure:00000000-0000-4000-8000-000000000004';
    const manualObsId = 'manual:00000000-0000-4000-8000-000000000001';
    const manualDoseId = 'manual-dose-0002';
    const hkDoseId =
      'healthkit:medicationDose:00000000-0000-4000-9000-000000000010';
    const filler =
      'Synthetic clinical note discussing blood pressure and daily medication adherence. '.repeat(
        400,
      );
    const payload = `${filler} ${obsId} ${manualObsId} ${hkDoseId} ${manualDoseId}`;

    const found = await findEvidenceIdentifiers(database, payload);
    expect(found).toEqual([obsId, manualObsId, hkDoseId, manualDoseId]);

    const baseData = createLocalEvidenceData(database);
    const memoryStorage = new SqlCipherAgentMemoryStorage(database);
    const registry = new LocalEvidenceReferenceRegistry();
    const snapshot = await loadFeatureEvidenceSnapshot(
      {
        ...baseData,
        repository: createRecordRepository(database),
        memoryStorage,
        rag: { index: async () => undefined, search: async () => [] },
        loadMemoryRecords: async () => [
          {
            id: 'mem-redaction-1',
            kind: 'fact',
            text: `References ${manualDoseId} and ${obsId}.`,
            meta: {
              createdAt: now,
              updatedAt: now,
              confidence: 1,
              reviewState: { status: 'approved' },
            },
          },
        ],
      } as never,
      registry,
      new AbortController().signal,
      '혈압',
      undefined,
      true,
    );
    expect(snapshot.items.length).toBeGreaterThan(0);
    for (const item of snapshot.items) {
      expect(item.sourceKind).toBe('personal_record');
      const serialized = JSON.stringify(item);
      expect(serialized).not.toContain(obsId);
      expect(serialized).not.toContain(manualDoseId);
    }
  } finally {
    await fixture.close();
  }
}, 30_000);
