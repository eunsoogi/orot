import { appDataReads } from '../../conversationTools/appDataReads';
import {
  pagedArtifactQuerySchema,
  rejectsPagedArtifactRequest,
  pagedArtifactReference,
  pagedArtifactBatch,
  exceedsPagedArtifactPayload,
} from './pagedArtifactPresentation';
import { createResearchPagingState } from './researchPagingState';
import type { EvidenceItem, EvidenceSearchTool } from '@orot/agent-runtime';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { parseConversationArtifactInput } from './conversationArtifactInput';
import { readResearchSource } from './researchSourceReader';

/** Search retained public snapshots without treating generated web explanations as source text. */
export function createResearchArtifactTool(
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  /** A retained cursor is live state even when a later page has no next token. */
  onPagingState?: (hasPagingState: boolean) => void,
  paging = createResearchPagingState(),
): EvidenceSearchTool {
  const cursors = paging.state.tokens;
  onPagingState?.(cursors.size > 0);
  return {
    id: appDataReads.research,
    sourceKind: 'generated_artifact',
    execution: 'local_read_only',
    description:
      'Search previously retained public research snapshots. Publication entries contain citation metadata only; web explanations are generated historical text, not original passages or verified clinical facts. Use the continuation token to inspect older results.',
    inputSchema: pagedArtifactQuerySchema(),
    parseInput: parseConversationArtifactInput,
    async search(request) {
      const parsed = parseConversationArtifactInput(request.input);
      if (
        !parsed ||
        rejectsPagedArtifactRequest(request) ||
        !data.researchArtifactDiscovery
      )
        throw new Error('Research discovery scope is unavailable.');
      const query = parsed.query as string;
      const token = parsed.cursor as string | undefined;
      const continuation = token ? cursors.get(token) : undefined;
      if (
        token &&
        (!continuation ||
          continuation.query !== query ||
          continuation.scope !== request.operationRunId)
      )
        throw new Error('Research cursor is invalid.');
      const discovery = await data.researchArtifactDiscovery();
      const page = await discovery.search({
        query,
        cursor: continuation?.cursor,
        limit: request.resultLimit,
        signal: request.signal,
      });
      const items: EvidenceItem[] = [];
      const parents: { id: string; revision: string }[] = [];
      let omitted = page.unavailableCount;
      let lastEmitted: string | undefined;
      let resumeCursor: string | undefined;
      for (const meta of page.items) {
        const detail = await discovery.readForModel(meta.id, request.signal);
        if (!detail || detail.metadata.revision !== meta.revision) {
          omitted++;
          continue;
        }
        const readSource = (signal: AbortSignal) =>
          readResearchSource(data, registry, meta.id, meta.revision, signal);
        // Validate retained inputs per item so one already-changed or removed
        // snapshot is omitted alone instead of failing unrelated page matches.
        const initialSource = await readSource(request.signal);
        if (request.signal.aborted)
          throw new Error('Research search was cancelled.');
        if (initialSource.status !== 'available') {
          omitted++;
          continue;
        }
        const content = JSON.stringify({
          type: meta.type,
          createdAt: meta.createdAt,
          originFeature: meta.originFeature,
          provider: meta.providerId,
          model: meta.modelId,
          sourceStatus: 'historical_snapshot',
          warning:
            detail.content.source.kind === 'publication'
              ? 'Citation metadata only; publication abstract was not retained.'
              : 'Historical AI-generated public web explanation, not an original passage or independently verified fact.',
          source: detail.content.source,
          generatedText:
            (request.executionLimits === 'unbounded'
              ? detail.content.generatedText
              : detail.content.generatedText?.slice(0, 1200)) ?? null,
          excerptTruncated:
            request.executionLimits !== 'unbounded' &&
            (detail.content.generatedText?.length ?? 0) > 1200,
        });
        for (const id of await data.findIdentifiers(content, request.signal))
          registry.registerSensitiveIdentifier(id);
        const itemInput = {
          reference: pagedArtifactReference(
            meta,
            () => meta.eventTime,
            'unknown',
          ),
          content,
          readSource,
          validate: async (signal: AbortSignal) =>
            (await readSource(signal)).status === 'available' &&
            (await discovery.readForModel(meta.id, signal)) !== null,
        };
        let item = registry.add(itemInput);
        if (exceedsPagedArtifactPayload(() => [...items, item], request)) {
          if (lastEmitted) {
            resumeCursor = lastEmitted;
            break;
          }
          item = registry.add({
            ...itemInput,
            content: JSON.stringify({
              type: meta.type,
              createdAt: meta.createdAt,
              sourceStatus: 'historical_snapshot',
              warning:
                'Historical research snapshot; open its citation for the saved source and any generated explanation.',
              excerptTruncated: true,
            }),
          });
          if (exceedsPagedArtifactPayload(() => [item], request))
            throw new Error('Research metadata exceeds the payload limit.');
        }
        items.push(item);
        parents.push({ id: meta.id, revision: meta.revision });
        lastEmitted = meta.id;
      }
      if (request.signal.aborted)
        throw new Error('Research search was cancelled.');
      if (items.length) {
        const failedBefore = registry.failedReads;
        const evidenceValid = await registry.revalidateEvidence(
          items,
          request.signal,
        );
        if (request.signal.aborted)
          throw new Error('Research search was cancelled.');
        // Always compare page revisions before attributing a failure to a
        // snapshot change, so reader exceptions are not misdiagnosed as changes.
        const pageValid = await discovery.revalidatePage(
          parents,
          request.signal,
        );
        if (request.signal.aborted)
          throw new Error('Research search was cancelled.');
        if (!pageValid)
          throw new Error('A research snapshot changed during search.');
        if (!evidenceValid)
          throw new Error(
            registry.failedReads > failedBefore
              ? 'Research discovery scope is unavailable.'
              : 'A research snapshot changed during search.',
          );
      }
      const nextCursor = resumeCursor ?? page.nextCursor;
      if (nextCursor && !Number.isSafeInteger(paging.state.sequence + 1))
        throw new Error('Research cursor sequence exhausted.');
      const nextToken = nextCursor
        ? `research-page-${++paging.state.sequence}`
        : undefined;
      if (nextToken && nextCursor) {
        if (cursors.size >= 1024) cursors.delete(cursors.keys().next().value!);
        cursors.set(nextToken, {
          query,
          scope: request.operationRunId,
          cursor: nextCursor,
        });
      }
      onPagingState?.(cursors.size > 0);
      return pagedArtifactBatch(
        items,
        () => (omitted ? ['Some research snapshots were unavailable.'] : []),
        omitted,
        nextToken,
        () => request.resultLimit,
      );
    },
  };
}
