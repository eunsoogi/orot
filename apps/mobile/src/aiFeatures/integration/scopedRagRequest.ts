import { ScopedHealthRun } from '../../healthEvidence/healthContext/scopedHealthRun';
import {
  withScopedConversationRetention,
  retainScopedConversationRun,
} from '../../ragConversation/scopedConversationRetention';
import type {
  RagConversationObserver,
  RagConversationOutcome,
} from '../../ragConversation/service';
import type { ConversationEntryContext } from './conversationIntent';
import * as background from './conversationBackgroundProvider';
import * as voiceSelection from './conversationVoiceSelection';

type RequestOwner = {
  request: string;
  photo: ReturnType<typeof background.photo>;
  signal: AbortSignal;
  scopedRun?: ScopedHealthRun;
};

/** A report request owns its exact reader lifetime and may lend it to the
 * existing retained artifact writer. Concurrent turns cannot borrow a
 * shared registry's other report scope. Ordinary conversation is unchanged. */
export async function withScopedRagRequest(
  question: string,
  parentSignal: AbortSignal | undefined,
  observer: RagConversationObserver | undefined,
  entry: ConversationEntryContext | undefined,
  work: (owner: RequestOwner) => Promise<RagConversationOutcome>,
): Promise<RagConversationOutcome> {
  const request = question.trim();
  const photo = background.photo(observer);
  if (!voiceSelection.validConversationInput(request, photo))
    return { status: 'failure', kind: 'validation_failed' };
  const linked = background.scope(parentSignal, observer);
  const signal = linked.controller.signal;
  const scopedRun =
    entry?.intent === 'possibilities' ||
    entry?.intent === 'visit-questions' ||
    entry?.intent === 'daily-report'
      ? new ScopedHealthRun(signal)
      : undefined;
  const dispose = async () => {
    try {
      await scopedRun?.dispose();
    } finally {
      linked.dispose();
    }
  };
  return withScopedConversationRetention(
    signal,
    !!scopedRun && !!observer?.onRetentionCandidate,
    async () => {
      const retained = retainScopedConversationRun(signal, scopedRun, dispose);
      try {
        return await work({ request, photo, signal, scopedRun });
      } finally {
        if (!retained) await dispose();
      }
    },
  );
}
