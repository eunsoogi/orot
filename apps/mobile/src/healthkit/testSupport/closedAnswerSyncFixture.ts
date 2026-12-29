import { captureSymptomSummarySources } from '../../aiFeatures/integration/symptomSummarySources';
import { registerHealthContextEvidence } from '../../aiFeatures/integration/healthContextEvidence';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import type { HealthContextTopic } from '../../healthEvidence/healthContext/types';
import type { TypedHeartRateCategory } from '../../healthEvidence/typedHeartRateEvidence';
import { readClosedToModelUse } from '../../storage/closedToModelUse';
import type { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { syncCommonObservationChanges } from '../commonObservations/sync';
import type { CommonObservationFeature } from '../commonObservations/types';
import { applyDefinitionSnapshot } from '../medications/definitions';
import { syncDoseEventChanges } from '../medications/doseEventSync';
import { medication, page } from '../medications/testSupport';
import { syncHealthKitSleep } from '../sleep/importer';
import type { HealthKitSampleSnapshot } from '../types';

// What a sync of Apple Health does to an answer about a period (#4624,
// decision 16). Synthetic samples through the app's own importers.
export type F = Awaited<ReturnType<typeof setup>>;
/** One sync: the samples that Apple Health adds or sends again, and the IDs
 * that it reports as deleted. */
export type Sync = (
  f: F,
  samples: readonly HealthKitSampleSnapshot[],
  deleted?: readonly string[],
) => Promise<unknown>;
let minutes = 0;
/** Syncs before the question ran before now, and the ones after it later. */
let hour = -1;
export const beforeQuestion = () => {
  hour = -1;
};
export const later = () =>
  new Date(Date.now() + hour * 3_600_000 + ++minutes * 1000).toISOString();
export const common =
  (feature: CommonObservationFeature): Sync =>
  (f, samples, deleted) =>
    syncCommonObservationChanges({
      feature,
      repository: f.repository,
      healthKit: {
        querySampleChanges: async () =>
          page(samples, `cursor-${++minutes}`, deleted),
      },
      permissionPreviouslyRequested: true,
      now: later,
    } as Parameters<typeof syncCommonObservationChanges>[0]);
export const sleep: Sync = (f, samples, deleted) =>
  syncHealthKitSleep({
    repository: f.repository,
    healthKit: {
      querySampleChanges: async () =>
        page(samples, `cursor-${++minutes}`, deleted),
    },
    now: later,
  });
export const doses: Sync = (f, samples, deleted) =>
  syncDoseEventChanges(
    {
      querySampleChanges: async () =>
        page(samples, `cursor-${++minutes}`, deleted),
    },
    f.repository,
    null,
    later,
  );
export const definitions = (f: F, ...change: readonly object[]) =>
  applyDefinitionSnapshot(
    f.repository,
    {
      status: 'completed',
      availability: 'available',
      readAuthorization: 'notObservable',
      completeSnapshot: true,
      medications: [
        { ...medication('medication-concept-1', '합성약'), ...change[0] },
        ...change.slice(1),
      ],
    } as Parameters<typeof applyDefinitionSnapshot>[1],
    later,
  );

/** An answer to a question about this period. The app stores only the period. */
export async function ask(
  f: F,
  topic: HealthContextTopic,
  typedHeartRateCategory?: TypedHeartRateCategory,
) {
  const scopeWindow = typedHeartRateCategory
    ? { ...window, typedHeartRateCategory }
    : window;
  const registry = new LocalEvidenceReferenceRegistry();
  const item = registerHealthContextEvidence({
    registry,
    read: f.read,
    report: await f.read(scopeWindow, [topic]),
    scope: {
      kind: 'health_context_period',
      version: 1,
      topic,
      window: scopeWindow,
    },
  });
  const { sources } = await captureSymptomSummarySources(
    {
      presentation: 'symptom_summary',
      hypotheses: [
        {
          title: '',
          summary: '',
          supportingEvidence: [item],
          contraryEvidence: [],
          missingData: [],
          uncertainty: '',
        },
      ],
    },
    registry,
    new AbortController().signal,
  );
  await f.save('asked', {
    sources,
    citations: sources.map(source => source.reference),
  });
  hour = 1;
}
export const closed = async (f: F) =>
  (await readClosedToModelUse(f.db, ['asked'])).has('asked');
