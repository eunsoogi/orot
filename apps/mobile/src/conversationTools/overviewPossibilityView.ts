import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import { prepareOverviewPossibilityToolSource } from './overviewPossibilityToolSource';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { JsonObject } from '@orot/model-runtime';
import { jsonByteLength } from '../aiFeatures/integration/evidenceUtils';

const view = 'overview_possibility';

export function withOverviewPossibilityView(
  base: EvidenceSearchTool,
  input: Omit<
    Parameters<typeof prepareOverviewPossibilityToolSource>[0],
    'signal'
  > & {
    readonly operationRunId: string;
    readonly data: AiFeatureLocalData;
    readonly registry: LocalEvidenceReferenceRegistry;
  },
  read = prepareOverviewPossibilityToolSource,
): EvidenceSearchTool {
  const discover = input.data.conversationArtifactDiscovery;
  const properties = base.inputSchema.properties;
  if (
    base.id !== 'local-conversation-artifacts' ||
    !discover ||
    !properties ||
    typeof properties !== 'object' ||
    Array.isArray(properties)
  )
    return base;
  const existing = (properties as JsonObject).view;
  const prior =
    existing &&
    typeof existing === 'object' &&
    !Array.isArray(existing) &&
    'enum' in existing &&
    Array.isArray(existing.enum)
      ? existing.enum
      : [];

  const parseInput: EvidenceSearchTool['parseInput'] = value => {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !('view' in value) ||
      value.view !== view
    )
      return base.parseInput(value);
    if (Object.keys(value).some(key => key !== 'query' && key !== 'view'))
      return undefined;
    const plain = base.parseInput({
      query: 'query' in value ? value.query : undefined,
    });
    return plain ? { ...plain, view } : undefined;
  };
  return {
    ...base,
    description:
      base.description +
      ' Use view=overview_possibility for the exact current typed Possibilities card in the active conversation. Never substitute a previous session or prose copy.',
    inputSchema: {
      ...base.inputSchema,
      properties: {
        ...properties,
        view: { type: 'string', enum: [...prior, view] },
      },
    },
    parseInput,
    async search(request) {
      if (request.input.view !== view) return base.search(request);
      const current = () =>
        !request.signal.aborted &&
        input.current() &&
        request.operationRunId === input.operationRunId;
      const batch = (items: EvidenceBatch['items']): EvidenceBatch => ({
        items,
        coverage: [
          {
            sourceKind: 'generated_artifact',
            searchedSourceIds: items.map(item => item.sourceId),
            gaps: items.length ? [] : ['overview_possibility_unavailable'],
            truncated: false,
            resultLimit: request.resultLimit,
            returnedCount: items.length,
            // An unavailable view is reported to the model but does not block
            // an answer from the turn's other evidence.
            ...(items.length ? {} : { unavailable: true as const }),
          },
        ],
        conflicts: [],
      });
      if (
        !current() ||
        !parseInput(request.input) ||
        !request.allowedScope.sourceKinds.includes('generated_artifact') ||
        request.allowedScope.sourceIds ||
        request.allowedScope.timeRange ||
        !Number.isSafeInteger(request.resultLimit) ||
        request.resultLimit < 1 ||
        request.resultLimit > 8 ||
        (request.executionLimits !== 'unbounded' &&
          (!Number.isSafeInteger(request.maxPayloadBytes) ||
            request.maxPayloadBytes < 2048))
      )
        return batch([]);
      const prepared = await read({
        ...input,
        current,
        signal: request.signal,
      });
      if (
        !prepared ||
        !current() ||
        (request.executionLimits !== 'unbounded' &&
          jsonByteLength(prepared.content) > request.maxPayloadBytes - 1024)
      )
        return batch([]);
      const discovery = await discover(input.registry);
      if (!current()) return batch([]);
      const artifactId = prepared.stamp.artifactId;
      const detail = await discovery.read(artifactId, request.signal);
      if (
        !detail ||
        detail.metadata.id !== artifactId ||
        detail.metadata.createdAt !== prepared.stamp.createdAt ||
        detail.sourceStatus !== 'current' ||
        !current()
      )
        return batch([]);
      const { metadata } = detail;
      for (const id of await input.data.findIdentifiers(
        prepared.content,
        request.signal,
      ))
        input.registry.registerSensitiveIdentifier(id);
      if (
        !current() ||
        !(await prepared.revalidate(request.signal)) ||
        !current()
      )
        return batch([]);
      return batch([
        input.registry.add({
          reference: {
            sourceKind: 'generated_artifact',
            sourceId: metadata.id,
            evidenceId: metadata.id,
            sourceRevision: metadata.revision,
            evidenceRevision: metadata.revision,
            locator: {
              kind: 'generated_artifact',
              type: 'conversation_turn',
              view,
            },
            effectiveTime: null,
            reviewState: 'unreviewed',
          },
          content: prepared.content,
          async readSource(signal) {
            if (!(await prepared.revalidate(signal)))
              return { status: 'changed' };
            const fresh = await discovery.read(metadata.id, signal);
            if (
              !fresh ||
              fresh.metadata.revision !== metadata.revision ||
              fresh.sourceStatus !== 'current' ||
              !(await prepared.revalidate(signal))
            )
              return { status: 'changed' };
            return {
              status: 'available',
              document: {
                sourceKind: 'generated_artifact',
                metadata: fresh.metadata,
                conversation: fresh.content,
                sources: fresh.sources,
                sourceStatus: fresh.sourceStatus,
              },
            };
          },
          validate: prepared.revalidate,
        }),
      ]);
    },
  };
}
