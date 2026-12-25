import { audioSource } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { commonObservationRecordId } from '../../healthkit/commonObservations/mapper';
import { syncCommonObservationChanges } from '../../healthkit/commonObservations/sync';
import {
  healthKit,
  page,
} from '../../healthkit/commonObservations/testSupport/sync';
import type { setup } from './conversationHistoryDisplayFixture';

type Fixture = Awaited<ReturnType<typeof setup>>;

const sampleId = 'synthetic-sample';
export const deleteInApp = (f: Fixture) =>
  f.repository.delete('health_observation', f.inside.id);
/** The importer's own path for a sample that Apple Health reports as gone. */
async function deleteBySync(f: Fixture) {
  const result = await syncCommonObservationChanges({
    feature: 'heartRate',
    repository: f.repository,
    now: () => '2026-10-06T00:00:00Z',
    healthKit: healthKit([
      page({ deletedSampleIds: [sampleId], cursor: 'after-deletion' }),
    ]),
  });
  expect(result.deleted).toBe(1);
}
/** How a cited health observation goes, and the ID it has in that case. */
export const recordDeletions: [
  string,
  (f: Fixture) => Promise<unknown>,
  string,
][] = [
  ['the person', deleteInApp, 'inside'],
  [
    'Apple Health sync',
    deleteBySync,
    commonObservationRecordId('heartRate', sampleId),
  ],
  [
    'the person after it was added again',
    async f => {
      await deleteInApp(f);
      await f.repository.put('health_observation', f.inside);
      await deleteInApp(f);
    },
    'inside',
  ],
];

// A symptom, a document or recording, a manual note and a meal each have their
// own deletion rules beside the ones for a health observation.
export const otherRecordKinds = [
  'symptom_entry',
  'source_record',
  'manual_history',
  'meal_record',
] as const;
type OtherKind = (typeof otherRecordKinds)[number];

export async function putRecordOfKind(f: Fixture, kind: OtherKind) {
  const id = `synthetic-${kind}`;
  const at = '2026-10-01T02:00:00.000Z';
  if (kind === 'symptom_entry')
    await f.repository.put(kind, {
      id,
      description: 'Synthetic symptom',
      status: 'active',
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    });
  else if (kind === 'source_record')
    await f.repository.put(kind, audioSource(id));
  else if (kind === 'meal_record')
    await f.db.execute(
      "INSERT INTO meal_entries (id, effective_at, local_date, ingested_at, payload_json) VALUES (?, ?, '2026-10-01', ?, '{}')",
      [id, at, at],
    );
  else
    await f.db.execute(
      "INSERT INTO manual_history_entries (id, entry_kind, date_known, recorded_at, ingested_at, payload_json) VALUES (?, 'note', 0, ?, ?, '{}')",
      [id, at, at],
    );
  return id;
}

export async function deleteRecordOfKind(
  f: Fixture,
  kind: OtherKind,
  id: string,
) {
  if (kind === 'symptom_entry') await f.repository.delete(kind, id);
  else if (kind === 'source_record')
    await f.repository.sourceRecords.delete(id);
  else if (kind === 'meal_record')
    await f.db.execute('DELETE FROM meal_entries WHERE id = ?', [id]);
  else
    await f.db.execute('DELETE FROM manual_history_entries WHERE id = ?', [id]);
}
