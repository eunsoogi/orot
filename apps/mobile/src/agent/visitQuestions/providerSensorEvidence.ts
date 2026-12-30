import type { EvidenceSearchTool } from '@orot/agent-runtime';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';
import type { VisitQuestionEvidenceMetadata } from './evidence';
import { visitQuestionCitationKey } from './evidence';
import type { HealthContextTopic } from '../../healthEvidence/healthContext/types';

/** Bulk sensor retrieval uses the existing period-source contract so every
 * contributing row remains covered by generation/deletion and saved-source checks. */
export async function projectVisitSensorEvidence(input: {
  collection: VisitQuestionEvidenceCollection;
  periodTool?: EvidenceSearchTool;
  metadata: ReadonlyMap<string, VisitQuestionEvidenceMetadata>;
  signal?: AbortSignal;
}): Promise<VisitQuestionEvidenceCollection> {
  const sensorKeys = new Set<string>();
  const topics = new Set<HealthContextTopic>();
  for (const item of input.collection.batch.items) {
    const key = visitQuestionCitationKey(item);
    const topic = input.collection.metadataByCitation.get(key)?.sensorTopic;
    if (!topic) continue;
    sensorKeys.add(key);
    topics.add(topic);
  }
  if (!sensorKeys.size) return input.collection;
  if (!input.periodTool)
    throw new Error(
      'Period aggregation is unavailable; raw series are not provider evidence.',
    );
  const signal = input.signal ?? new AbortController().signal;
  const period = await input.periodTool.search({
    operationRunId: 'visit-sensor-period',
    operationKey: 'period-read',
    input: { topics: [...topics], detail: 'summary' },
    allowedScope: { sourceKinds: ['personal_record'] },
    resultLimit: topics.size,
    maxPayloadBytes: 65536,
    executionLimits: 'unbounded',
    signal,
  });
  if ('status' in period || !period.items.length || signal.aborted)
    throw new Error('Sensor period evidence could not be prepared.');
  const items = [
    ...input.collection.batch.items.filter(
      item => !sensorKeys.has(visitQuestionCitationKey(item)),
    ),
    ...period.items,
  ];
  const metadataByCitation = new Map(input.collection.metadataByCitation);
  for (const item of period.items) {
    const key = visitQuestionCitationKey(item);
    const metadata = input.metadata.get(key);
    if (!metadata?.healthContextSource)
      throw new Error('Sensor period provenance is unavailable.');
    metadataByCitation.set(key, metadata);
  }
  return {
    ...input.collection,
    metadataByCitation,
    batch: {
      ...input.collection.batch,
      items,
      // Coverage describes the combined source-kind batch, not the nested period tool in isolation.
      coverage: [
        ...new Set([
          ...items.map(item => item.sourceKind),
          ...input.collection.batch.coverage.map(entry => entry.sourceKind),
          ...period.coverage.map(entry => entry.sourceKind),
        ]),
      ].map(sourceKind => {
        const sourceItems = items.filter(
          item => item.sourceKind === sourceKind,
        );
        const original = input.collection.batch.coverage.find(
          entry => entry.sourceKind === sourceKind,
        );
        const coverages = [
          ...input.collection.batch.coverage,
          ...period.coverage,
        ].filter(entry => entry.sourceKind === sourceKind);
        return {
          ...original,
          sourceKind,
          ...(original?.selectionMethod
            ? { selectionMethod: original.selectionMethod }
            : {}),
          searchedSourceIds: [
            ...new Set(coverages.flatMap(entry => entry.searchedSourceIds)),
          ],
          gaps: [...new Set(coverages.flatMap(entry => entry.gaps))],
          truncated: coverages.some(entry => entry.truncated),
          resultLimit: original?.resultLimit ?? sourceItems.length,
          returnedCount: sourceItems.length,
        };
      }),
    },
  };
}
