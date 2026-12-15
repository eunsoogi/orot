import type { WarmConversationSelectionProof } from '../../ragConversation/conversationWarmAdmission';
import { warmAccountSelection } from '../../providers/selection/warmAccountSelection';
import type { ConversationSessionOptions } from '../../ragConversation/conversationSessionTypes';
import type { createConversationSessionStorage } from './conversationSessionStorage';

type Target = Awaited<
  ReturnType<NonNullable<ConversationSessionOptions['continuousSession']>>
>;
type Lease = Pick<Target, 'id' | 'version'>;

/** Recheck exact local identity and the canonical existing lease. A previously
 * admitted pair is not proof that the server still offers this model: the
 * unchanged late runner must resolve the live catalog before consent/dispatch.
 */
export async function warmNativeChatGPTSelection(
  prior: Target | undefined,
  lease: Lease,
  signal: AbortSignal,
  openStorage: ReturnType<typeof createConversationSessionStorage>,
): Promise<WarmConversationSelectionProof | undefined> {
  if (prior?.id !== lease.id || prior.version !== lease.version) return;
  const model = prior.model;
  const proof = await warmAccountSelection(
    model,
    prior.selectionCurrent,
    signal,
  );
  if (!proof) return;
  const { current, assertCurrent } = proof;
  // Ownership can change across the adapter's promise boundary, before storage opens.
  assertCurrent();
  const storage = await openStorage();
  assertCurrent();
  if (!(await storage.validateWarmLease(model, lease, signal)))
    throw new Error('The conversation owner is unavailable.');
  assertCurrent();
  return {
    current,
    recheckOwner: async requestSignal =>
      current() &&
      (await storage.validateWarmLease(model, lease, requestSignal)) &&
      current(),
  };
}
