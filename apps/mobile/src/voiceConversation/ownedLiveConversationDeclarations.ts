import {
  conversationNativeToolDefinition,
  createLiveToolManifest,
  type EvidenceSearchTool,
} from '@orot/agent-runtime';
import { stable } from '../aiFeatures/integration/stableEvidenceReference';
import type { LiveCommonRegistration } from './nativeLiveCommonConversation';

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
