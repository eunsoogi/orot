import {
  conversationNativeToolDefinition,
  createLiveToolManifest,
  type EvidenceSearchTool,
} from '@orot/agent-runtime';
import { stable } from '../aiFeatures/integration/stableEvidenceReference';
import type {
  LiveCommonRegistration,
  LiveCommonWitness,
} from './nativeLiveCommonConversation';
import { liveStockHealthCatalog } from './liveStockHealthDescriptor';

type Definition = Pick<
  EvidenceSearchTool,
  'id' | 'description' | 'inputSchema'
>;
type Registration = LiveCommonRegistration['tools'];

/** Derive invocation declarations from the prepared Chat tools, never from a
 * parallel Live implementation. Native transport must attest this exact set
 * and order; a mismatch does not permit a partial registration or dispatch. */
export function matchesOwnedLiveConversationDeclarations(
  prepared: readonly Definition[],
  registered: Registration,
) {
  const manifest = createLiveToolManifest(
    prepared.map(conversationNativeToolDefinition),
  );
  // V3 attests only wire declarations. An alias alone cannot prove its
  // canonical ID, because another catalog can assign the same alias.
  return (
    !!manifest &&
    registered.every(
      (declaration, index) => declaration.name === prepared[index]?.id,
    ) &&
    stable(manifest.declarations) === stable(registered)
  );
}

/** Overlay app IDs only after registration was matched to the prepared tools. */
export function ownedLiveTurnCatalog(
  prepared: readonly Definition[],
  registered: Registration,
) {
  return prepared.map((tool, index) => ({
    ...registered[index]!,
    canonicalId: tool.id,
  }));
}

export function canonicalLiveCommonRegistration(
  witness: LiveCommonWitness,
): LiveCommonRegistration {
  return Object.freeze({
    ...witness,
    policy: 'common-tools-v3',
    providerId: 'openai-live-responses',
    recipient: 'OpenAI Responses (Live)',
    manifestRevision: 'canonical-health-context-v3',
    tools: liveStockHealthCatalog.manifest.tools,
  });
}
