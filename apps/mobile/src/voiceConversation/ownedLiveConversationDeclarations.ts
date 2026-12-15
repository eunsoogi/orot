import {
  conversationNativeToolDefinition,
  createLiveToolManifest,
  nativeToolParameterSchema,
  type EvidenceSearchTool,
} from '@orot/agent-runtime';
import { stable } from '../aiFeatures/integration/stableEvidenceReference';
import type {
  LiveCommonRegistration,
  LiveCommonWitness,
} from './nativeLiveCommonConversation';
import { offerConversationTools } from '../conversationTools/conversationToolOffer';
import { voiceCallToolRequest } from './liveConversationToolPolicy';
import { liveCommonCatalog } from './liveConversationReadCatalog';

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

/** Offer the stock tool to the Live graph only when the current registration
 * carries its exact canonical declaration within the turn's source scope. The
 * graph then sees the whole registered catalog, as text Conversation does; the
 * called tool alone still passes its own read proof. */
export function permitsRegisteredLiveTool(
  registered: Registration,
  sourceKinds: readonly EvidenceSearchTool['sourceKind'][],
) {
  return (
    tool: Pick<EvidenceSearchTool, 'id' | 'sourceKind' | 'inputSchema'>,
  ) => {
    const declaration = registered.find(({ name }) => name === tool.id);
    return (
      !!declaration &&
      sourceKinds.includes(tool.sourceKind) &&
      stable(nativeToolParameterSchema(tool.inputSchema)) ===
        stable(declaration.parameters)
    );
  };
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
  searchTools: readonly string[] = [],
): LiveCommonRegistration {
  const { manifest } = liveCommonCatalog(witness.policy);
  // The consent version limits which tools the manifest carries at all; the
  // shared builder decides which of those this call is offered.
  const offer = offerConversationTools(
    voiceCallToolRequest(searchTools, manifest.tools),
  );
  const tools = manifest.tools.filter(tool => offer.offers(tool.name));
  return Object.freeze({
    ...witness,
    providerId: 'openai-live-responses',
    recipient: 'OpenAI Responses (Live)',
    manifestRevision:
      manifest.revision as LiveCommonRegistration['manifestRevision'],
    tools: Object.freeze(tools),
  });
}
