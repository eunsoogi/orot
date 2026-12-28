import type { ComposerDocument } from './composerDocuments';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type { RagConversationObserver } from './conversationObserver';
import type { ConversationSessions } from './conversationSessionTypes';
import { entryIntentSender } from './entryIntentSender';

/** Sends one question with one held recording, saved result or set of health
 * records. The choice leaves the composer only once a model has replied; any
 * refusal or stop before that leaves it there, and the question returns. */
export async function sendComposerDocument(input: {
  readonly store: ConversationSessions;
  readonly id: number;
  readonly onSend: ConversationScreenProps['onSend'];
  readonly document: ComposerDocument;
  readonly current: () => boolean;
  readonly started: (controller: AbortController) => void;
  /** The last check of the exact source, right before the sender takes over. */
  readonly ready: () => Promise<boolean>;
  readonly observe: (
    signal: AbortSignal,
    isCurrent: () => boolean,
  ) => Partial<RagConversationObserver>;
}): Promise<void> {
  const { store, id, document, ready } = input;
  const { documents } = store.directPhotoDrafts;
  const text = store
    .getSnapshot()
    .sessions.find(session => session.id === id)
    ?.draft.trim();
  if (!text) return;
  const controller = documents.begin(document);
  if (!controller) return;
  input.started(controller);
  // Do not mark this sender warm or give the choice to a template or a retry.
  const send = entryIntentSender(store, id, input.onSend, 'composer');
  let answered = false;
  try {
    await store.send(id, async (question, history, signal, observer) => {
      const stop = () => controller.abort();
      signal?.addEventListener('abort', stop, { once: true });
      const isCurrent = () =>
        !signal?.aborted &&
        !controller.signal.aborted &&
        documents.holds(document) &&
        input.current();
      if (question !== text || !isCurrent() || !(await ready()) || !isCurrent())
        return { status: 'unavailable' };
      documents.admit(document, controller);
      const outcome = await send(question, history, signal, {
        ...observer,
        ...input.observe(controller.signal, isCurrent),
      });
      answered =
        !signal?.aborted &&
        outcome.status !== 'failure' &&
        outcome.status !== 'unavailable';
      return outcome;
    });
  } finally {
    documents.settle(document, controller, answered);
  }
}
