import { appDataReads } from './appDataReads';
import { parseConversationArtifactInput } from '../aiFeatures/integration/conversationArtifactInput';
import {
  pagedArtifactQuerySchema,
  rejectsPagedArtifactRequest,
  pagedArtifactReference,
  pagedArtifactBatch,
  pagedArtifactSourceReader,
  exceedsPagedArtifactPayload,
} from '../aiFeatures/integration/pagedArtifactPresentation';
import type { EvidenceItem, EvidenceSearchTool } from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { registerArtifactSource } from '../aiFeatures/integration/artifactLineage';
import { artifactExcerpt } from '../aiFeatures/integration/artifactExcerpt';
import { summaryArtifactCoverage } from '../aiFeatures/integration/summaryArtifactCoverage';

import { artifactCursorState } from '../aiFeatures/integration/artifactCursorState';

type SummaryDiscovery = Awaited<
  ReturnType<NonNullable<AiFeatureLocalData['summaryArtifactDiscovery']>>
>;

/** The matches that pass the check of the finished page before any is read. A
 * summary that already fails it must not refuse the unrelated ones. */
async function usableSummaries<T extends { id: string; revision: string }>(
  discovery: Pick<SummaryDiscovery, 'revalidatePage'>,
  matches: readonly T[],
  signal: AbortSignal,
): Promise<readonly T[]> {
  if (!matches.length || (await discovery.revalidatePage(matches, signal)))
    return matches;
  const usable: T[] = [];
  for (const match of matches)
    if (await discovery.revalidatePage([match], signal)) usable.push(match);
  if (signal.aborted) throw new Error('Artifact search was cancelled.');
  return usable;
}

/** Search retained AI text as historical output, never as an independent clinical fact. */
export function createSummaryArtifactTool(
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  options: {
    readonly scope?: string;
    readonly onPage?: (
      query: string,
      cursor: string | null,
      items: readonly EvidenceItem[],
    ) => void;
    readonly referenceOnly?: boolean;
  } = {},
): EvidenceSearchTool {
  const state = artifactCursorState(registry, 'summary');
  return {
    id: appDataReads.generated,
    sourceKind: 'generated_artifact',
    execution: 'local_read_only',
    description:
      'Find previously saved AI summaries, daily reports, or disease possibilities. These are historical generated interpretations, not verified medical facts. Use the returned continuation token to inspect older pages.',
    inputSchema: pagedArtifactQuerySchema(),
    parseInput: parseConversationArtifactInput,
    async search(request) {
      const parsed = parseConversationArtifactInput(request.input);
      if (
        !parsed ||
        rejectsPagedArtifactRequest(request) ||
        !data.summaryArtifactDiscovery
      )
        throw new Error('The generated artifact search scope is unavailable.');
      const query = parsed.query as string;
      const scope = options.scope ?? request.operationRunId;
      const token = parsed.cursor as string | undefined;
      const continuation = token ? state.tokens.get(token) : undefined;
      if (
        token &&
        (!continuation ||
          continuation.query !== query ||
          continuation.scope !== scope)
      )
        throw new Error('The generated artifact cursor is invalid.');
      const discovery = await data.summaryArtifactDiscovery(registry);
      // The continuation of a list on the screen reads nothing for a model.
      const read = options.referenceOnly
        ? discovery.read
        : discovery.readForModel;
      const page = await discovery.search({
        query,
        limit: request.resultLimit,
        cursor: continuation?.cursor,
        signal: request.signal,
      });
      const items: EvidenceItem[] = [];
      const parents: { id: string; revision: string }[] = [];
      const registrations: Array<() => void> = [];
      let omitted = page.unavailableCount;
      let lastEmittedId: string | undefined;
      let resumeCursor: string | undefined;
      const usable = await usableSummaries(
        discovery,
        page.items,
        request.signal,
      );
      omitted += page.items.length - usable.length;
      for (const metadata of usable) {
        const detail = await read(metadata.id, request.signal);
        if (!detail || detail.metadata.revision !== metadata.revision) {
          // It passed the check of the page before: a record that was marked as
          // deleted since then refuses the page below.
          if (!detail) parents.push(metadata);
          omitted += 1;
          continue;
        }
        const sourceStatus = detail.sourceStatus;
        const excerpt = artifactExcerpt(
          metadata,
          detail.content,
          sourceStatus,
          detail.sources,
          request.executionLimits === 'unbounded',
        );
        let compact = Boolean(options.referenceOnly);
        const body = compact ? excerpt.compact : excerpt.full;
        for (const id of await data.findIdentifiers(body, request.signal))
          registry.registerSensitiveIdentifier(id);
        const readSource = pagedArtifactSourceReader(
          signal => discovery.read(metadata.id, signal),
          metadata,
          sourceStatus,
          current => ({
            sourceKind: 'generated_artifact' as const,
            metadata: current.metadata,
            analysis: current.content,
            sourceStatus: current.sourceStatus,
          }),
        );
        const itemInput = {
          reference: pagedArtifactReference(metadata, () => null, 'unreviewed'),
          content: body,
          readSource,
          validate: async (signal: AbortSignal) =>
            (await readSource(signal)).status === 'available' &&
            (await read(metadata.id, signal)) !== null,
        };
        let item = registry.add(itemInput);
        // Only legacy bounded callers reserve envelope space; interactive results stay complete.
        if (exceedsPagedArtifactPayload(() => [...items, item], request)) {
          if (lastEmittedId) {
            // Resume after the last emitted result so this matching artifact is not skipped.
            resumeCursor = lastEmittedId;
            break;
          }
          compact = true;
          item = registry.add({ ...itemInput, content: excerpt.compact });
          if (exceedsPagedArtifactPayload(() => [item], request))
            throw new Error('Artifact metadata exceeds the requested size.');
        }
        items.push(item);
        parents.push({ id: metadata.id, revision: metadata.revision });
        lastEmittedId = metadata.id;
        registrations.push(() => {
          for (const section of compact ? [] : detail.content.hypotheses) {
            for (const reference of [
              ...section.supportingEvidence,
              ...section.contraryEvidence,
            ]) {
              if (reference.sourceKind !== 'external_medical')
                registerArtifactSource(
                  registry,
                  request.operationRunId,
                  reference,
                  {
                    id: metadata.id,
                    revision: metadata.revision,
                    sourceStatus,
                  },
                );
            }
          }
        });
      }
      if (
        items.length &&
        !(await registry.revalidateEvidence(items, request.signal))
      )
        throw new Error('A saved summary changed during search.');
      if (
        items.length &&
        !(await discovery.revalidatePage(parents, request.signal))
      )
        throw new Error('A saved summary changed during search.');
      if (request.signal.aborted)
        throw new Error('Artifact search was cancelled.');
      for (const register of registrations) register();
      const nextCursor = resumeCursor ?? page.nextCursor;
      const nextToken = nextCursor ? `page-${++state.sequence}` : undefined;
      if (nextToken && nextCursor) {
        if (state.tokens.size >= 1024)
          state.tokens.delete(state.tokens.keys().next().value!);
        state.tokens.set(nextToken, { scope, query, cursor: nextCursor });
      }
      options.onPage?.(query, nextToken ?? null, items);
      return pagedArtifactBatch(
        items,
        () => summaryArtifactCoverage(omitted, page.unknownLineageCount ?? 0),
        omitted,
        nextToken,
        () => request.resultLimit,
      );
    },
  };
}
