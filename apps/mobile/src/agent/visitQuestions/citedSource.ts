import type { EvidenceReference } from '@orot/agent-runtime';
import type { ManualHistoryRepository } from '@orot/storage';
import { parseHealthContextScope } from '../../healthEvidence/healthContext/scope';
import {
  loadCitedMemory,
  type CitedMemoryPort,
  type CitedSource,
} from './citedMemory';
import {
  isManualHistoryReference,
  loadCitedManualHistory,
  loadCitedOverview,
  loadCitedRecords,
  overviewMembers,
} from './citedRecords';
import {
  conversationMetadata,
  parseConversationLocator,
  type VisitConversationSourcePort,
} from './conversationEvidence';
import {
  visitQuestionCitationKey,
  type VisitQuestionEvidenceMetadata,
} from './evidence';
import type {
  VisitQuestionChunkBuilder,
  VisitQuestionEvidenceRepository,
} from './evidenceRevalidation';
import { reloadPersonalVisitEvidence } from './reloadPersonalEvidence';
import { savedSpanId } from './savedSpanReference';
import type { VisitQuestionRefusalReason } from './saveRefusal';
import type { VisitQuestionEvidenceItem } from './taskContract';

export interface CitedSourcePorts {
  readonly repository: VisitQuestionEvidenceRepository & {
    readonly manualHistory?: Pick<
      ManualHistoryRepository,
      'getEvidence' | 'get'
    >;
  };
  readonly buildChunks: VisitQuestionChunkBuilder;
  readonly memory?: CitedMemoryPort;
  readonly conversation?: VisitConversationSourcePort;
  readonly reloadPeriod?: (
    reference: EvidenceReference,
  ) => Promise<CitedSource>;
}

/** Reads one cited record or note again for a save. It answers with the current
 * source while that is what the question cites, or with why it is not. A read
 * that fails throws: it says nothing about the source. */
export async function loadCitedSource(
  ports: CitedSourcePorts,
  item: VisitQuestionEvidenceItem,
): Promise<CitedSource> {
  if (item.sourceKind === 'reviewed_memory')
    return loadCitedMemory(ports.memory, item);
  if (parseHealthContextScope(item.locator)) {
    if (!ports.reloadPeriod)
      throw new Error('The cited health period could not be read.');
    return ports.reloadPeriod(item);
  }
  const conversation = parseConversationLocator(item.locator);
  if (conversation) {
    if (!ports.conversation)
      throw new Error('The cited photo or meal could not be read.');
    const current = await ports.conversation.reload(conversation);
    if (current)
      return { item: current, metadata: conversationMetadata(conversation) };
    return {
      refused: (await ports.conversation.exists(conversation))
        ? 'evidence_changed'
        : 'source_deleted',
    };
  }
  const { repository, buildChunks } = ports;
  if (isManualHistoryReference(item))
    return loadCitedManualHistory(repository.manualHistory, item);
  const members = overviewMembers(item);
  if (members) return loadCitedOverview(repository, buildChunks, item, members);
  // A saved link that was shown without a read cites its span as it is now.
  if (savedSpanId(item))
    return (
      (await reloadPersonalVisitEvidence(repository, buildChunks, item)) ?? {
        refused: 'source_deleted',
      }
    );
  return (await loadCitedRecords(repository, buildChunks, [item]))[0]!;
}

/** The cited-source reads of one prepared visit. Each current source is added to
 * the evidence that the save may cite. */
export function createCitedSources(
  ports: CitedSourcePorts,
  metadata: Map<string, VisitQuestionEvidenceMetadata>,
) {
  return {
    async loadCitedSource(
      item: VisitQuestionEvidenceItem,
    ): Promise<
      VisitQuestionEvidenceItem | { refused: VisitQuestionRefusalReason }
    > {
      const loaded = await loadCitedSource(ports, item);
      if ('refused' in loaded) return loaded;
      metadata.set(visitQuestionCitationKey(loaded.item), loaded.metadata);
      return loaded.item;
    },
    /** Notes, photos and meals live outside the save transaction, so they are
     * read once more just before it. The transaction itself checks the rest. */
    async stillCurrentForSave(citations: readonly VisitQuestionEvidenceItem[]) {
      for (const item of citations) {
        const known = metadata.get(visitQuestionCitationKey(item));
        if (!known) return false;
        if (
          (item.sourceKind === 'reviewed_memory' || known.conversationSource) &&
          'refused' in (await loadCitedSource(ports, item))
        )
          return false;
      }
      return true;
    },
  };
}
