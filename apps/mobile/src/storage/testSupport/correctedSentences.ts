import type { EvidenceItem, EvidenceSearchTool } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import {
  audioSource,
  healthObservation,
  transcriptSegment,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { toolsFor } from '../../aiFeatures/integration/featureServiceExecution';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { captureSymptomSummarySources } from '../../aiFeatures/integration/symptomSummarySources';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createSelectedRecordingTranscriptTool } from '../../conversationTools/selectedRecordingTranscriptTool';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { sendHeldRecording } from '../../ragConversation/testSupport/heldRecording';
import type { Fixture, Reason } from './closingReasons';
import { researchOver, summaryOver } from './closingReasonsThroughReports';

/** One synthetic recording with two transcript sentences, and one health record
 * made from each. A result uses sentence 0 or its record. */
export const recording = 'the-recording';
export const sentenceId = (n: number, revision = 1) =>
  `sentence-${n}:r${revision}`;
export const recordId = (n: number) => `record-of-sentence-${n}`;
export const sentenceText = (n: number) => `합성 문장 ${n}`;
export const correctedText = (revision = 1) => `고친 합성 문장 ${revision}`;
type Store = Pick<Fixture, 'db' | 'repository'>;
export type RecordSource = Extract<
  Fixture['saved']['sources'][number],
  { records: unknown }
>;
const at = '2026-10-01T01:00:00.000Z';

export async function saveRecording({ repository }: Store) {
  await repository.put('source_record', {
    ...audioSource(recording),
    contentHash: `sha256:${'e'.repeat(64)}`,
  });
  await repository.transcripts.append(
    [0, 1].map(n => ({
      ...transcriptSegment(recording, sentenceText(n)),
      id: sentenceId(n),
      transcriptId: `sentence-${n}`,
      segmentOrdinal: n,
      audioRange: { startMs: 100 + n * 2000, endMs: 1900 + n * 2000 },
    })),
  );
  // As the review of a visit recording saves what the person approved.
  for (const n of [0, 1])
    await repository.put('health_observation', {
      ...healthObservation(recordId(n), 'encounter_plan', at),
      observationKind: 'other',
      value: { kind: 'text', text: `합성 계획 ${n}` },
      provenance: {
        origin: 'derived',
        sourceRecordIds: [recording, sentenceId(n)],
        source: {
          system: 'encounter-processing',
          sourceIdentifier: 'synthetic',
        },
      },
    });
}

/** The person corrects a sentence, as the transcript editor saves it. */
export const correctSentence = (
  { repository }: Pick<Store, 'repository'>,
  n = 0,
  revision = 1,
) =>
  repository.transcripts.correct(
    sentenceId(n, revision),
    correctedText(revision),
    `2026-10-05T00:00:0${revision}.000Z`,
  );

/** The app's local data over the synthetic database. */
export const sentenceData = (db: SqlDatabase) =>
  Object.assign(localData([]).data, createLocalEvidenceData(db), {
    repository: createLocalHealthEvidenceRepository(db),
  });

/** The source of a result as the app captures it from what a tool returned. */
async function captured(
  { db }: Store,
  evidenceId: string,
  find: (
    data: AiFeatureLocalData,
    registry: LocalEvidenceReferenceRegistry,
  ) => EvidenceSearchTool,
): Promise<RecordSource> {
  const data = sentenceData(db);
  const registry = new LocalEvidenceReferenceRegistry();
  const { signal } = new AbortController();
  const found = await find(data, registry).search({
    ...{ operationRunId: 'run', operationKey: 'key', signal },
    ...{ input: { query: '합성 계획' }, resultLimit: 8 },
    ...{ maxPayloadBytes: 200_000 },
    allowedScope: { sourceKinds: ['personal_record'] },
  });
  const items: readonly EvidenceItem[] = 'status' in found ? [] : found.items;
  const item = items.find(
    one => registry.resolve(one)?.evidenceId === evidenceId,
  );
  if (!item) throw new Error(`The tool did not return ${evidenceId}.`);
  const { sources } = await captureSymptomSummarySources(
    {
      presentation: 'symptom_summary',
      hypotheses: [
        {
          ...{ title: 'Synthetic', summary: 'Synthetic', uncertainty: '' },
          ...{ missingData: [], contraryEvidence: [] },
          supportingEvidence: [item],
        },
      ],
    } as never,
    registry,
    signal,
  );
  return sources[0] as RecordSource;
}

/** Sentence 0 from the recording that the person attached to a question. */
export async function sentenceSource(f: Store, revision = 1) {
  const held = sendHeldRecording(recording, () => true);
  const source = await captured(f, sentenceId(0, revision), (data, registry) =>
    createSelectedRecordingTranscriptTool(data, registry, held.ticket),
  );
  held.answered();
  return source;
}
/** The health record that was made from sentence 0. */
export const recordSource = (f: Store) =>
  captured(f, recordId(0), (data, registry) => {
    const tool = toolsFor(undefined, data, registry, 8, true, 'rag').find(
      ({ id }) => id === 'local-personal-records',
    );
    if (!tool) throw new Error('The records tool is missing.');
    return tool;
  });

const saved =
  (source: (f: Fixture) => Promise<RecordSource>) => async (f: Fixture) => {
    await saveRecording(f);
    return source(f);
  };
const sentence = saved(f => sentenceSource(f));
const record = saved(recordSource);
const over = (source: NonNullable<Reason['source']>): Reason => ({
  source,
  close: f => correctSentence(f),
});
export const reasonsThroughTranscripts = {
  'cited transcript sentence corrected': over(sentence),
  'sentence behind the cited record corrected': over(record),
  'sentence behind the cited summary corrected': over(summaryOver(sentence)),
  'sentence behind the cited research corrected': over(researchOver(sentence)),
};
