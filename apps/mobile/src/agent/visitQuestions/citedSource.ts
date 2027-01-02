import type { VisitQuestionHealthContextSource } from '@orot/domain';
import { parseHealthContextScope } from '../../healthEvidence/healthContext/scope';
import { loadCitedMemory, type CitedMemoryPort } from './citedMemory';
import {
  isManualHistoryReference,
  loadCitedOverview,
  loadCitedRecords,
  overviewMembers,
} from './citedRecords';
import {
  conversationMetadata,
  parseConversationLocator,
} from './conversationEvidence';
import {
  visitQuestionCitationKey,
  type VisitQuestionEvidence,
  type VisitQuestionEvidenceMetadata,
} from './evidence';
import type {
  VisitQuestionChunkBuilder,
  VisitQuestionEvidenceRepository,
} from './visitEvidencePorts';
import { reloadPersonalVisitEvidence } from './reloadPersonalEvidence';
import { savedSpanId } from './savedSpanReference';
import type { VisitQuestionEvidenceItem } from './taskContract';

/** A cited period as it was when the question was written. */
export type PeriodRead = Pick<
  VisitQuestionHealthContextSource,
  'deletionGeneration' | 'measurementKinds'
>;

export interface CitedSourcePorts {
  readonly repository: VisitQuestionEvidenceRepository;
  readonly buildChunks: VisitQuestionChunkBuilder;
  readonly memory?: CitedMemoryPort;
  readonly loadPeriod?: (
    item: VisitQuestionEvidenceItem,
    read?: PeriodRead,
  ) => Promise<VisitQuestionEvidence>;
}

/** The provenance of one cited source for a save. A question is saved with the
 * source that it was written from, also when that source changed or was deleted
 * meanwhile. A read that fails throws: it says nothing about the source. */
export async function loadCitedSource(
  ports: CitedSourcePorts,
  item: VisitQuestionEvidenceItem,
  period?: PeriodRead,
): Promise<VisitQuestionEvidence> {
  if (item.sourceKind === 'reviewed_memory')
    return loadCitedMemory(ports.memory, item);
  if (parseHealthContextScope(item.locator)) {
    if (!ports.loadPeriod)
      throw new Error('The cited health period could not be read.');
    return ports.loadPeriod(item, period);
  }
  const conversation = parseConversationLocator(item.locator);
  if (conversation)
    return { item, metadata: conversationMetadata(conversation) };
  const { repository, buildChunks } = ports;
  if (isManualHistoryReference(item))
    return {
      item,
      metadata: {
        sourceRecordIds: [item.evidenceId],
        sourceRecordRevisions: [],
        sourceDates: [],
      },
    };
  const members = overviewMembers(item);
  if (members) return loadCitedOverview(repository, buildChunks, item, members);
  // A saved link that was shown without a read cites its span as it is now.
  const spanId = savedSpanId(item);
  if (spanId)
    return (
      (await reloadPersonalVisitEvidence(repository, buildChunks, item)) ?? {
        item,
        metadata: {
          sourceRecordIds: [],
          sourceRecordRevisions: [],
          sourceDates: [],
          evidenceSpanId: spanId,
        },
      }
    );
  return (await loadCitedRecords(repository, buildChunks, [item]))[0]!;
}

/** The cited-source reads of one prepared visit. Each source is added to the
 * evidence that the save may cite. */
export function createCitedSources(
  ports: CitedSourcePorts,
  metadata: Map<string, VisitQuestionEvidenceMetadata>,
) {
  return {
    async loadCitedSource(
      item: VisitQuestionEvidenceItem,
      period?: PeriodRead,
    ): Promise<VisitQuestionEvidenceItem> {
      const loaded = await loadCitedSource(ports, item, period);
      metadata.set(visitQuestionCitationKey(loaded.item), loaded.metadata);
      return loaded.item;
    },
  };
}
