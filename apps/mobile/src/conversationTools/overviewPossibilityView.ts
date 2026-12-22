import {
  parseArtifactView,
  completeConversationArtifactView,
  rejectsGeneratedArtifactViewRequest,
} from './artifactViewBuilder';
import { viewParameter } from './viewParameter';
import { bindGeneratedArtifactViewRequest } from './generatedArtifactViewRequest';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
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

  const parseInput = parseArtifactView(base, candidate =>
    candidate === view ? view : undefined,
  );
  const bindRequest = bindGeneratedArtifactViewRequest(
    view,
    input,
    'overview_possibility_unavailable',
  );
  return {
    ...base,
    inputSchema: {
      ...base.inputSchema,
      properties: {
        ...properties,
        view: viewParameter(
          [...prior, view],
          'Use view=overview_possibility for the exact current typed Possibilities card in the active conversation. Never substitute a previous session or prose copy.',
          existing,
        ),
      },
    },
    parseInput,
    async search(request) {
      const owned = bindRequest(request);
      if (!owned) return base.search(request);
      const { current, batch } = owned;
      if (
        !current() ||
        !parseInput(request.input) ||
        rejectsGeneratedArtifactViewRequest(request)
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
      return completeConversationArtifactView({
        current,
        confirm: () => prepared.revalidate(request.signal),
        batch,
        registry: () => input.registry,
        metadata,
        view,
        prepared,
        discovery,
      });
    },
  };
}
