import { createLocalEvidenceSnapshot } from '../evidenceSnapshot';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { presentEvidenceSource } from '../evidenceSourcePresentation';
import {
  healthObservation,
  inventory,
  repository,
  noStaleEvidence,
} from '../testSupport/personalEvidenceTestSupport';
import { HealthObservationSchema } from '@orot/domain';
import { chunkStructuredRecord } from '@orot/rag';
import { materialValues } from '../materialValues';

test('all personal evidence payloads explain step units without changing the source quantity', async () => {
  const record = HealthObservationSchema.parse({
    ...healthObservation('synthetic-steps', []).record,
    concept: 'step_count',
    effectiveAt: '2035-01-01T00:00:00Z',
    endedAt: '2035-01-01T00:05:00Z',
    value: { kind: 'quantity', amount: 233, unit: 'count' },
  });
  const records = [{ kind: 'health_observation' as const, record }];
  const persisted = chunkStructuredRecord('health_observation', record);
  const snapshot = await createLocalEvidenceSnapshot({
    records,
    inventory: inventory(records),
    persistedChunks: [persisted],
    loadCurrentPersistedChunks: async () => [persisted],
    ...noStaleEvidence,
    repository: repository(records),
    memoryRecords: [],
    memoryStorage: { listRecords: async () => [] },
    registry: new LocalEvidenceReferenceRegistry(),
  });
  const { content } = snapshot.items[0]!;
  expect(materialValues(content)).toContain(persisted.text);
  expect(content).toContain('"unit":"걸음"');
  expect(snapshot.items[0]?.content).toContain('steps_not_occurrences');
  expect(snapshot.items[0]?.effectiveTime).toBe('2035-01-01T00:00:00Z');
  // Derive the local clock independently of the app's date formatter.
  const end = new Date('2035-01-01T00:05:00Z');
  const clock = [end.getHours(), end.getMinutes()]
    .map(part => String(part).padStart(2, '0'))
    .join(':');
  const localEnd = `${end.getFullYear()}년 ${end.getMonth() + 1}월 ${end.getDate()}일 ${clock}`;
  expect(content).toContain(`"endedAt":"${localEnd}"`);
  expect(materialValues(content)).toContain('"endedAt":"2035-01-01T00:05:00Z"');
  expect(record.value).toEqual({
    kind: 'quantity',
    amount: 233,
    unit: 'count',
  });
});

test('explains a saved HealthKit sleep category and interval without inventing a nightly total', async () => {
  const record = HealthObservationSchema.parse({
    ...healthObservation('synthetic-sleep', []).record,
    concept: 'HKCategoryTypeIdentifierSleepAnalysis',
    provenance: {
      origin: 'imported',
      sourceRecordIds: [],
      source: { system: 'healthkit' },
    },
    effectiveAt: '2035-01-01T00:00:00Z',
    endedAt: '2035-01-01T00:30:00Z',
    value: { kind: 'text', text: '3' },
  });
  const records = [{ kind: 'health_observation' as const, record }];
  const persisted = chunkStructuredRecord('health_observation', record);
  const snapshot = await createLocalEvidenceSnapshot({
    records,
    inventory: inventory(records),
    persistedChunks: [persisted],
    loadCurrentPersistedChunks: async () => [persisted],
    ...noStaleEvidence,
    repository: repository(records),
    memoryRecords: [],
    memoryStorage: { listRecords: async () => [] },
    registry: new LocalEvidenceReferenceRegistry(),
  });
  expect(snapshot.items[0]?.content).toContain('코어 수면');
  expect(snapshot.items[0]?.content).toContain('30분');
  expect(materialValues(snapshot.items[0]!.content)).toContain('1800');
  expect(snapshot.items[0]?.content).toContain(
    'single_sample_not_nightly_total',
  );
  expect(
    presentEvidenceSource({ sourceKind: 'personal_record', records })[0]?.hero
      ?.body,
  ).toBe('코어 수면');
});
