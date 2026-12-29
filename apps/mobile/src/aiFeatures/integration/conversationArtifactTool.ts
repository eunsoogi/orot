import { conversationToolDescriptions } from '../../conversationTools/conversationToolDeclarations';
import { appDataReads } from '../../conversationTools/appDataReads';
import {
  pagedArtifactQuerySchema,
  rejectsPagedArtifactRequest,
  pagedArtifactReference,
  pagedArtifactBatch,
  pagedArtifactSourceReader,
  exceedsPagedArtifactPayload,
} from './pagedArtifactPresentation';
import { hasHeartRateAnswerSource } from './heartRateAnswerReuse';
import type { EvidenceItem, EvidenceSearchTool } from '@orot/agent-runtime';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { registerArtifactSource } from './artifactLineage';
import { isVisitConversationEvidenceReference } from './visitConversationArtifactSource';
import { parseConversationArtifactInput } from './conversationArtifactInput';
import {
  conversationArtifactExcerpt,
  compactConversationArtifactExcerpt,
} from './conversationArtifactExcerpt';

import { artifactCursorState } from './artifactCursorState';

/** Return bounded prior answers as historical AI output, with revalidated parent and source links. */
export function createConversationArtifactTool(
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  options: {
    readonly scope?: string;
    readonly referenceOnly?: boolean;
    readonly onPage?: (
      query: string,
      cursor: string | null,
      items: readonly EvidenceItem[],
    ) => void;
  } = {},
): EvidenceSearchTool {
  const cursorState = artifactCursorState(registry, 'conversation');
  return {
    id: appDataReads.conversation,
    sourceKind: 'generated_artifact',
    execution: 'local_read_only',
    description: conversationToolDescriptions[appDataReads.conversation],
    inputSchema: pagedArtifactQuerySchema(),
    parseInput: parseConversationArtifactInput,
    async search(request) {
      const parsed = parseConversationArtifactInput(request.input);
      if (
        !parsed ||
        rejectsPagedArtifactRequest(request) ||
        !data.conversationArtifactDiscovery
      )
        throw new Error(
          'The conversation artifact search scope is unavailable.',
        );
      const query = parsed.query as string;
      const scope = options.scope ?? request.operationRunId;
      const token = parsed.cursor as string | undefined;
      const continuation = token ? cursorState.tokens.get(token) : undefined;
      if (
        token &&
        (!continuation ||
          continuation.scope !== scope ||
          continuation.query !== query)
      )
        throw new Error('The conversation artifact cursor is invalid.');
      const discovery = await data.conversationArtifactDiscovery(registry);
      // The continuation of a list on the screen reads nothing for a model.
      const read = options.referenceOnly
        ? discovery.read
        : discovery.readForModel;
      const page = await discovery.search({
        query,
        cursor: continuation?.cursor,
        limit: request.resultLimit,
        signal: request.signal,
        ...(options.referenceOnly ? {} : { forModel: true }),
      });
      const items: EvidenceItem[] = [];
      const parents: { id: string; revision: string }[] = [];
      const registrations: Array<() => void> = [];
      let omitted = page.unavailableCount;
      let lastCursor: string | undefined;
      let resumeCursor: string | undefined;
      for (const [index, metadata] of page.items.entries()) {
        const detail = await read(metadata.id, request.signal);
        if (!detail || detail.metadata.revision !== metadata.revision) {
          omitted++;
          continue;
        }
        if (hasHeartRateAnswerSource(detail.sources, registry)) {
          omitted++;
          continue;
        }
        const sourceStatus = detail.sourceStatus;
        // The meal permission and the photo reader belong to Visit Questions.
        // A found answer must not hand its meals or photos to a source tool.
        const disclosed = detail.sources.filter(
          source => !isVisitConversationEvidenceReference(source, registry),
        );
        const body = options.referenceOnly
          ? compactConversationArtifactExcerpt(metadata, sourceStatus)
          : conversationArtifactExcerpt(
              metadata,
              detail.content,
              disclosed,
              sourceStatus,
              request.executionLimits === 'unbounded',
            );
        for (const id of await data.findIdentifiers(body, request.signal))
          registry.registerSensitiveIdentifier(id);
        const latest = await read(metadata.id, request.signal);
        if (
          !latest ||
          latest.metadata.revision !== metadata.revision ||
          latest.sourceStatus !== sourceStatus
        ) {
          omitted++;
          continue;
        }
        const readSource = pagedArtifactSourceReader(
          signal => discovery.read(metadata.id, signal),
          metadata,
          sourceStatus,
          current => ({
            sourceKind: 'generated_artifact' as const,
            metadata: current.metadata,
            conversation: current.content,
            sources: current.sources,
            sourceStatus: current.sourceStatus,
          }),
        );
        const base = {
          reference: pagedArtifactReference(metadata, () => null, 'unreviewed'),
          readSource,
          validate: async (signal: AbortSignal) =>
            (await readSource(signal)).status === 'available' &&
            (await read(metadata.id, signal)) !== null,
        };
        let item = registry.add({ ...base, content: body });
        let full = !options.referenceOnly;
        if (exceedsPagedArtifactPayload(() => [...items, item], request)) {
          if (lastCursor) {
            resumeCursor = lastCursor;
            break;
          }
          full = false;
          item = registry.add({
            ...base,
            content: compactConversationArtifactExcerpt(metadata, sourceStatus),
          });
          if (exceedsPagedArtifactPayload(() => [item], request))
            throw new Error('Artifact metadata exceeds the requested size.');
        }
        items.push(item);
        parents.push({ id: metadata.id, revision: metadata.revision });
        lastCursor = page.itemCursors[index];
        if (full)
          registrations.push(() => {
            for (const source of disclosed)
              if (source.sourceKind !== 'external_medical')
                registerArtifactSource(
                  registry,
                  request.operationRunId,
                  source,
                  {
                    id: metadata.id,
                    revision: metadata.revision,
                    sourceStatus,
                    catalog: 'conversation',
                  },
                );
          });
      }
      if (request.signal.aborted)
        throw new Error('Conversation search was cancelled.');
      if (
        items.length &&
        !(await registry.revalidateEvidence(items, request.signal))
      )
        throw new Error('A saved conversation changed during search.');
      if (
        items.length &&
        !(await discovery.revalidatePage(parents, request.signal))
      )
        throw new Error('A saved conversation changed during search.');
      for (const register of registrations) register();
      const nextCursor = resumeCursor ?? page.nextCursor;
      const nextToken = nextCursor
        ? `conversation-page-${++cursorState.sequence}`
        : undefined;
      if (nextToken && nextCursor) {
        if (cursorState.tokens.size >= 1024)
          cursorState.tokens.delete(cursorState.tokens.keys().next().value!);
        cursorState.tokens.set(nextToken, { scope, query, cursor: nextCursor });
      }
      options.onPage?.(query, nextToken ?? null, items);
      return pagedArtifactBatch(
        items,
        () => (omitted ? ['Some saved AI results could not be included.'] : []),
        omitted,
        nextToken,
        () => request.resultLimit,
      );
    },
  };
}
