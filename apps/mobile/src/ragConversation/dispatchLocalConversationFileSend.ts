import {
  currentFileConversationSender,
  matchesCurrentLocalFileDraft,
  type LocalFileDraftSnapshot,
} from './currentFileConversationTurn';
import { t } from '../i18n';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import {
  consumeVerifiedLocalFileText,
  type ConversationFileReceipt,
} from './conversationFileNativeModule';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type {
  ConversationSender,
  ConversationSessions,
} from './conversationSessionTypes';

type Result =
  | { readonly status: 'answer'; readonly text: string }
  | {
      readonly status:
        | 'busy'
        | 'cancelled'
        | 'unavailable'
        | 'unreadable'
        | 'size_exceeded'
        | 'no_evidence'
        | 'insufficient';
    };

export async function dispatchLocalConversationFileSend(input: {
  readonly store: ConversationSessions;
  readonly id: number;
  readonly draftKey: string;
  readonly draft: LocalFileDraftSnapshot;
  readonly receipt: ConversationFileReceipt;
  readonly selectedLabel: string;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  readonly onConsumed: () => void;
  readonly send: ConversationScreenProps['onSend'];
  readonly currentRoute: () => boolean;
  readonly subscribeRoute: (listener: () => void) => () => void;
}): Promise<Result> {
  const { store, id, signal, receipt } = input;
  const current = () =>
    !signal.aborted && input.isCurrent() && input.currentRoute();
  const canRead = bindLocalProtectedDataGeneration();
  if (!canRead) return { status: 'unavailable' };
  const session = () =>
    store.getSnapshot().sessions.find(item => item.id === id);
  const draft = input.draft.text;
  const ownsDraft = () => matchesCurrentLocalFileDraft(session(), input.draft);
  const question = draft.trim() || input.selectedLabel;
  if (
    !current() ||
    !ownsDraft() ||
    !(await canRead(() => current() && ownsDraft())) ||
    !ownsDraft()
  )
    return { status: 'cancelled' };
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  const stop = input.subscribeRoute(() => {
    if (!input.currentRoute()) abort();
  });
  let result: Result = { status: 'cancelled' };
  const sender: ConversationSender = async (
    submitted,
    previous,
    storeSignal,
    observer,
  ) => {
    const live = () =>
      !controller.signal.aborted && !storeSignal?.aborted && current();
    storeSignal?.addEventListener('abort', abort, { once: true });
    try {
      if (submitted !== question || !(await canRead(live)))
        return { status: 'unavailable' };
      const extracted = await consumeVerifiedLocalFileText(
        input.draftKey,
        receipt,
        controller.signal,
      );
      // The original is single-use. Invalidate its chip, but never another draft.
      if (extracted.status !== 'busy' && input.isCurrent()) input.onConsumed();
      if (!(await canRead(live))) return { status: 'unavailable' };
      if (extracted.status !== 'available') {
        result = extracted;
        return { status: 'unavailable' };
      }
      const { contentHash, sections } = extracted;
      const answer = await input.send(
        draft.trim() ? submitted : t('ragConversation.file.readSelected'),
        previous,
        controller.signal,
        {
          ...observer,
          inputOrigin: 'composer',
          selectedLocalFile: {
            sourceId: receipt.id,
            contentHash,
            sections,
            signal: controller.signal,
            isCurrent: live,
            protectedCurrent: () => canRead(live),
            citationProtection: canRead,
          },
        },
      );
      if (!(await canRead(live)))
        return { status: 'failure', kind: 'stale_evidence' };
      result =
        answer.status === 'answer'
          ? { status: 'answer', text: answer.answer }
          : answer.status === 'no_evidence' || answer.status === 'insufficient'
            ? { status: answer.status }
            : { status: 'unavailable' };
      return answer;
    } finally {
      storeSignal?.removeEventListener('abort', abort);
    }
  };
  try {
    const owned = currentFileConversationSender(sender, input.draft);
    if (draft.trim()) await store.send(id, owned);
    else await store.sendPrompt(id, question, owned);
    return result;
  } finally {
    stop();
    signal.removeEventListener('abort', abort);
  }
}
