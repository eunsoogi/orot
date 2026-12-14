import { confirmSelectedSource } from './confirmSelectedSource';
import { currentRecordingProtection } from './conversationRecordingPickerPage';
import { entryIntentSender } from './entryIntentSender';
import { runWithOrdinaryStockAttachment } from './conversationExecutionNativeModule';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type { ConversationSessions } from './conversationSessions';
import type { createConversationRecordingDraft } from './conversationRecordingDraft';
import type { pinRecordingChoice } from './savedAttachmentLabel';
import type { RecentMediaRow } from '../routes/recentSourceReader';

export function dispatchSelectedRecording({
  store,
  id,
  onSend,
  draft,
  current,
  pin,
  clear,
  onUnsupported,
}: {
  store: ConversationSessions;
  id: number;
  onSend: ConversationScreenProps['onSend'];
  draft: ReturnType<typeof createConversationRecordingDraft<RecentMediaRow>>;
  current(): boolean;
  pin: { readonly current: Awaited<ReturnType<typeof pinRecordingChoice>> };
  clear(): void;
  onUnsupported?: () => void;
}) {
  if (!draft.get() && !draft.busy()) return false;
  if (!current() || draft.busy()) return true;
  const session = store.getSnapshot().sessions.find(item => item.id === id);
  const text = session?.draft.trim();
  if (!text || session?.busy || session?.preparingSend) return true;
  const selectedPin = pin.current;
  if (!selectedPin?.current()) {
    clear();
    return true;
  }
  const ready = () =>
    current() &&
    !draft.busy() &&
    selectedPin === pin.current &&
    selectedPin.current() &&
    store
      .getSnapshot()
      .sessions.find(item => item.id === id)
      ?.draft.trim() === text;
  runWithOrdinaryStockAttachment(ready, onUnsupported, stockVeto => {
    const ticket = draft.claim(
      () => current() && selectedPin.current() && !stockVeto?.aborted,
    );
    if (!ticket) return;
    stockVeto?.addEventListener('abort', ticket.release, { once: true });
    const send = entryIntentSender(store, id, onSend, 'composer');
    // Do not mark this sender warm or give an attachment to an unrelated template or retry.
    return store
      .send(id, async (question, history, signal, observer) => {
        const isCurrent = () => !signal?.aborted && ticket.isCurrent();
        if (!isCurrent() || question !== text) return { status: 'unavailable' };
        const witness = await selectedPin.hold();
        const allowed =
          witness?.current() &&
          (await currentRecordingProtection()) &&
          witness.current();
        witness?.dispose();
        if (!allowed || !isCurrent()) {
          if (pin.current === selectedPin) clear();
          return { status: 'unavailable' };
        }
        if (!ticket.admit()) return { status: 'unavailable' };
        return send(question, history, signal, {
          ...observer,
          selectedRecordingTranscript: {
            sourceId: ticket.sourceId,
            confirm: confirmSelectedSource.bind(null, selectedPin.name),
            holdRevision: selectedPin.hold,
            signal: ticket.signal,
            isCurrent,
          },
        });
      })
      .finally(() => {
        stockVeto?.removeEventListener('abort', ticket.release);
        ticket.release();
      })
      .catch(() => {});
  });
  return true;
}
