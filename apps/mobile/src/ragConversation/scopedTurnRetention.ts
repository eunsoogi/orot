import type { ConversationArtifact } from '../storage/conversationArtifactCodec';
import type {
  ConversationRetentionCandidate,
  PrepareConversationRetention,
} from './conversationRetention';
import { scopedConversationRetentionOf } from './scopedConversationRetention';
import {
  bindScopedConversationArtifact,
  carryScopedConversationArtifact,
} from '../storage/scopedConversationArtifactProof';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';

const retired = () =>
  new RetainedSourceInvalidError('The original health evidence owner retired.');
/** Exact original scope stays with the existing retained turn's pending
 * preparation/artifact. No new model or witness on retry. */
export function createScopedTurnRetention(version: number) {
  const claimant = {};
  let owner: ReturnType<typeof scopedConversationRetentionOf>;
  const activities = new Set<object>();
  let releaseActivity: (() => Promise<void> | undefined) | undefined;
  const adopt = (
    value: ConversationRetentionCandidate | PrepareConversationRetention,
  ) => {
    const next = scopedConversationRetentionOf(value);
    if (owner && next !== owner) return false;
    if (next && !next.adopt(claimant)) return false;
    owner = next;
    if (owner && activities.size && !releaseActivity)
      releaseActivity = owner.holdToolActivity();
    return true;
  };
  const release = () => {
    const current = owner;
    owner = undefined;
    return current?.release();
  };
  return {
    beginActivity() {
      const token = {};
      activities.add(token);
      if (owner && !releaseActivity) releaseActivity = owner.holdToolActivity();
      return () => {
        if (!activities.delete(token) || activities.size) return;
        const releaseHeldActivity = releaseActivity;
        releaseActivity = undefined;
        return releaseHeldActivity?.();
      };
    },
    adoptPreparation: adopt,
    adoptCandidate(
      candidate: ConversationRetentionCandidate,
      value: ConversationArtifact,
    ) {
      const wasOwned = !!owner;
      if (!adopt(candidate)) throw retired();
      try {
        bindScopedConversationArtifact(candidate, value, owner, version);
      } catch (error) {
        if (!wasOwned) release();
        throw error;
      }
    },
    carry(original: ConversationArtifact, value: ConversationArtifact) {
      if (owner && !owner.current()) throw retired();
      carryScopedConversationArtifact(original, value, owner, version);
    },
    release,
  };
}
