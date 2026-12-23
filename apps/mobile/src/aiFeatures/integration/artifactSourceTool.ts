import { appDataReads } from '../../conversationTools/appDataReads';
import {
  addProviderJsonEvidence,
  providerJsonContent,
} from './providerObservationEvidence';
import {
  isBulkSensorObservation,
  summarizeProviderObservations,
} from './providerObservationProjection';
import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { artifactSource } from './artifactLineage';
import { presentEvidenceSource } from './evidenceSourcePresentation';
import { jsonByteLength } from './evidenceUtils';
import { isModelReadableMemoryRecord } from '../../memory/providerVisibleMemory';

function parseInput(value: unknown): JsonObject | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined;
  const input = value as Record<string, unknown>;
  if (
    Object.keys(input).length !== 1 ||
    typeof input.evidenceId !== 'string' ||
    !/^e\d{1,12}$/u.test(input.evidenceId)
  )
    return undefined;
  return { evidenceId: input.evidenceId };
}

/** Follow only a source disclosed by a previously retrieved artifact, with its current revision. */
export function createArtifactSourceTool(
  kind: 'personal_record' | 'reviewed_memory',
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
): EvidenceSearchTool {
  return {
    id:
      kind === 'personal_record'
        ? appDataReads.personalSource
        : appDataReads.memorySource,
    sourceKind: kind,
    execution: 'local_read_only',
    description:
      'Follow a source evidenceId disclosed by a saved AI result. The original source is revalidated before it is returned.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['evidenceId'],
      // Foundation Models does not support regex generation guidance. Keep the
      // exact ID grammar in parseInput, which also guards the read itself.
      properties: {
        evidenceId: {
          type: 'string',
          description: 'A disclosed source ID: e followed by 1 to 12 digits.',
        },
      },
    },
    parseInput,
    async search(request) {
      const parsed = parseInput(request.input);
      if (
        !parsed ||
        !request.allowedScope.sourceKinds.includes(kind) ||
        (request.allowedScope.sourceIds !== undefined &&
          request.allowedScope.sourceIds.length !== 1) ||
        request.allowedScope.timeRange ||
        !Number.isSafeInteger(request.resultLimit) ||
        request.resultLimit < 1 ||
        request.resultLimit > 8 ||
        (request.executionLimits !== 'unbounded' &&
          (!Number.isSafeInteger(request.maxPayloadBytes) ||
            request.maxPayloadBytes < 1024))
      )
        throw new Error('Artifact source scope is unavailable.');
      const lineage = artifactSource(
        registry,
        request.operationRunId,
        parsed.evidenceId as string,
      );
      if (!lineage || lineage.reference.sourceKind !== kind)
        throw new Error('Artifact source is unavailable.');
      const reference = lineage.reference;
      if (
        request.allowedScope.sourceIds &&
        !request.allowedScope.sourceIds.includes(reference.sourceId)
      )
        throw new Error('Artifact source is outside the selected scope.');
      const original = registry.resolve(reference);
      if (!original) throw new Error('Artifact source is unavailable.');
      const discovery =
        lineage.catalog === 'conversation'
          ? await data.conversationArtifactDiscovery?.(registry)
          : await data.summaryArtifactDiscovery?.(registry);
      if (!discovery) throw new Error('Artifact source is unavailable.');
      const readSource = async (signal: AbortSignal) => {
        const parent = await discovery.read(lineage.parentId, signal);
        if (!parent) return { status: 'missing' as const };
        if (
          parent.metadata.revision !== lineage.parentRevision ||
          parent.sourceStatus !== lineage.sourceStatus
        )
          return { status: 'changed' as const };
        const source = await registry.readSource(reference, signal);
        const latest = await discovery.read(lineage.parentId, signal);
        if (!latest) return { status: 'missing' as const };
        if (
          latest.metadata.revision !== lineage.parentRevision ||
          latest.sourceStatus !== lineage.sourceStatus
        )
          return { status: 'changed' as const };
        return source;
      };
      const result = await readSource(request.signal);
      if (
        result.status !== 'available' ||
        result.document.sourceKind === 'generated_artifact' ||
        (kind === 'reviewed_memory') !==
          (result.document.sourceKind === 'reviewed_memory')
      )
        throw new Error('Artifact source changed or is unavailable.');
      // The saved result keeps its citation for the person. A model that follows
      // it gets a completed empty read, not an unreadable-source notice.
      if (
        result.document.sourceKind === 'reviewed_memory' &&
        !isModelReadableMemoryRecord(result.document.record)
      )
        return {
          items: [],
          conflicts: [],
          coverage: [
            {
              sourceKind: kind,
              searchedSourceIds: [],
              gaps: [],
              truncated: false,
              resultLimit: request.resultLimit,
              returnedCount: 0,
            },
          ],
        } satisfies EvidenceBatch;
      // Tool-chosen IDs do not authorize raw samples. Only a host-bound exact record scope does.
      const document = result.document;
      const selectedRecord =
        document.sourceKind === 'personal_record' &&
        document.records.length === 1 &&
        request.allowedScope.sourceIds?.length === 1 &&
        original.evidenceId === document.records[0]!.record.id &&
        original.sourceId === original.evidenceId;
      const bulk =
        document.sourceKind === 'personal_record' &&
        !selectedRecord &&
        document.records.some(isBulkSensorObservation);
      const value =
        bulk && document.sourceKind === 'personal_record'
          ? {
              source: presentEvidenceSource({
                ...document,
                records: document.records.filter(
                  row => !isBulkSensorObservation(row),
                ),
              }),
              sensorSummaries: summarizeProviderObservations(
                document.records,
              ).map(group => group.content),
            }
          : presentEvidenceSource(document);
      const raw = JSON.stringify(value);
      for (const id of await data.findIdentifiers(raw, request.signal))
        registry.registerSensitiveIdentifier(id);
      const content = providerJsonContent(registry, value);
      if (
        request.executionLimits !== 'unbounded' &&
        jsonByteLength(content) > request.maxPayloadBytes - 1024
      )
        throw new Error('Artifact source exceeds the requested size.');
      const item = addProviderJsonEvidence(registry, {
        reference: original,
        value,
        readSource,
        validate: async signal =>
          (await readSource(signal)).status === 'available',
      });
      // Identifier scanning is asynchronous; verify both the source and parent after it finishes.
      if (
        !(await registry.revalidateEvidence([item], request.signal)) ||
        !(await discovery.revalidatePage(
          [{ id: lineage.parentId, revision: lineage.parentRevision }],
          request.signal,
        )) ||
        request.signal.aborted
      )
        throw new Error('Artifact source changed or is unavailable.');
      return {
        items: [item],
        conflicts: [],
        coverage: [
          {
            sourceKind: kind,
            searchedSourceIds: [item.sourceId],
            gaps: [],
            truncated: false,
            resultLimit: request.resultLimit,
            returnedCount: 1,
          },
        ],
      } satisfies EvidenceBatch;
    },
  };
}
