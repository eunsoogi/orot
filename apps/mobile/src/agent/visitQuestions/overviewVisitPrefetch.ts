import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { appDataReads } from '../../conversationTools/appDataReads';
import { conversationGeneratedTools } from '../../aiFeatures/integration/conversationGeneratedTools';
import type { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import type { CaptureVisitPeriodEmpty } from './overviewVisitPeriodEmptyProof';

type DirectOverviewPrefetch = {
  readonly tools: readonly EvidenceSearchTool[];
  readonly capture?: CaptureVisitPeriodEmpty;
};

const stockTools = new WeakSet<EvidenceSearchTool>();
const passiveCatalogIds = new Set<string>([
  appDataReads.generated,
  appDataReads.conversation,
  appDataReads.research,
  appDataReads.personalSource,
  appDataReads.memorySource,
]);
const prefetchCatalogs = new WeakMap<DirectOverviewPrefetch, () => boolean>();

/** Construct exact stock Visit browse offers; never brand arbitrary inputs or
 * selected material. Only the trusted constructor output can enter the set. */
export function createPassiveVisitGeneratedDiscovery(
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
): readonly EvidenceSearchTool[] {
  return conversationGeneratedTools(data, registry, undefined).tools.map(
    tool => {
      if (
        tool.execution !== 'local_read_only' ||
        !passiveCatalogIds.has(tool.id)
      )
        return tool;
      const offer = Object.freeze({ ...tool });
      stockTools.add(offer);
      return offer;
    },
  );
}

/** Proof is checked on the original unwrapped offers, after the protected
 * seed read. A copy, replacement, concrete sidecar, or unknown future offer
 * keeps ordinary planning. No selected evidence or permission is inferred. */
export function hasOnlyPassiveVisitDiscovery(prefetch: DirectOverviewPrefetch) {
  return prefetchCatalogs.get(prefetch)?.() === true;
}

export function overviewVisitPrefetch(
  input: {
    readonly directOverview?: boolean;
    readonly generatedTools?: readonly EvidenceSearchTool[];
    readonly prepared: {
      readonly overviewHealthContextTool?: EvidenceSearchTool;
      readonly captureOverviewEmptyPeriod?: CaptureVisitPeriodEmpty;
    };
  },
  buildTools: (
    tool: EvidenceSearchTool | undefined,
  ) => readonly EvidenceSearchTool[],
  remote: boolean,
): DirectOverviewPrefetch | undefined {
  if (!input.directOverview || remote) return undefined;
  const original = input.generatedTools;
  const snapshot = [...(original ?? [])];
  const prefetch = {
    tools: buildTools(input.prepared.overviewHealthContextTool),
    capture: input.prepared.captureOverviewEmptyPeriod,
  };
  prefetchCatalogs.set(
    prefetch,
    () =>
      input.generatedTools === original &&
      (original?.length ?? 0) === snapshot.length &&
      snapshot.every(
        (tool, i) => tool === original?.[i] && stockTools.has(tool),
      ),
  );
  return prefetch;
}
