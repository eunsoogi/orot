import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { localData } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createPassiveVisitGeneratedDiscovery } from '../overviewVisitPrefetch';

/** Builds passive summary, conversation, and research artifact discovery tools with empty synthetic catalogs. */
export function passiveVisitGeneratedTools() {
  const discover = async () => ({
    items: [],
    nextCursor: null,
    truncated: false,
  });
  const data = Object.assign(localData([]).data, {
    summaryArtifactDiscovery: async () => ({
      search: discover,
      resolve: () => undefined,
    }),
    conversationArtifactDiscovery: async () => ({
      search: discover,
      resolve: () => undefined,
    }),
    researchArtifactDiscovery: async () => ({
      search: discover,
      resolve: () => undefined,
    }),
  });
  return createPassiveVisitGeneratedDiscovery(
    data,
    new LocalEvidenceReferenceRegistry(),
  );
}
