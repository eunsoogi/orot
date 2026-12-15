import { HealthObservationSchema } from '@orot/domain';
import type { actualSendRetentionFixture } from './actualSendRetentionFixture';
import { restoreColdConversationRegistry } from '../restoreColdConversationRegistry';
import type { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { presentEvidenceSource } from '../evidenceSourcePresentation';

const period = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-03T00:00:00Z',
};
/** The removed heart-rate tool's input for this synthetic period. */
export const scope = { category: 'resting_heart_rate', ...period };
/** The same request through `local-health-context`. */
export const healthWindow = {
  ...period,
  timeZone: 'UTC',
  heartRate: 'resting_heart_rate',
};
export const fixtureBpm = 63;
export const record = HealthObservationSchema.parse({
  id: 'healthkit:restingHeartRate:private-source',
  effectiveAt: '2026-10-02T00:00:00Z',
  recordedAt: '2026-10-02T00:00:00Z',
  ingestedAt: '2026-10-02T00:00:00Z',
  provenance: {
    origin: 'imported',
    sourceRecordIds: ['private-source'],
    source: { system: 'healthkit' },
  },
  reviewState: { status: 'unreviewed' },
  observationKind: 'measurement',
  concept: 'resting_heart_rate',
  value: { kind: 'quantity', amount: fixtureBpm, unit: 'count/min' },
});

type Fixture = Awaited<ReturnType<typeof actualSendRetentionFixture>>;

/** A saved heart-rate answer keeps its text and source. It opens and
 * restores from storage without a new read approval, and it is still not
 * replayed as prior dialogue. Deleting the source record still withdraws it. */
export async function assertHeartRateRetention(
  f: Fixture['f'],
  data: Fixture['data'],
  acceptedSnapshot: ReturnType<LocalEvidenceReferenceRegistry['snapshot']>,
  signal: AbortSignal,
  answer: string,
) {
  const saved = await f.storage.read('typed-answer');
  expect(saved?.answer).toContain(answer);
  expect(saved?.sources).toHaveLength(1);
  expect(saved?.sources[0]).toMatchObject({
    kind: 'health_context_period',
    scope: {
      window: { typedHeartRateCategory: 'resting_heart_rate', ...period },
    },
  });
  expect(
    await f.storage.readProtectedPromptHistory(
      'session',
      (await f.storage.activeSessionVersion('session'))!,
      ['typed-answer'],
      signal,
    ),
  ).toEqual([]);
  const restored = await restoreColdConversationRegistry({
    snapshot: acceptedSnapshot,
    sources: saved!.sources,
    data,
    signal,
  });
  const [entry] = restored.snapshot().entries;
  const opened = await restored.readSource(entry!.alias, signal);
  if (opened.status !== 'available')
    throw new Error('The saved heart-rate source did not open.');
  expect(JSON.stringify(presentEvidenceSource(opened.document))).toContain(
    String(fixtureBpm),
  );
  await f.repository.delete('health_observation', record.id);
  await expect(f.storage.read('typed-answer')).resolves.toBeNull();
}
