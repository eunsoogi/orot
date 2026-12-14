import type { ConversationSessions } from './conversationSessionTypes';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type { generatedMaterialSelection } from './generatedMaterialSelection';
import { entryIntentSender } from './entryIntentSender';
import { runWithOrdinaryStockAttachment } from './conversationExecutionNativeModule';
import { confirmSelectedSource } from './confirmSelectedSource';
type Catalog = NonNullable<
  Awaited<ReturnType<typeof generatedMaterialSelection>>
>;
export function sendSelectedMaterial(
  store: ConversationSessions,
  id: number,
  onSend: ConversationScreenProps['onSend'],
  ticket: { sending?: AbortController },
  choice: NonNullable<Awaited<ReturnType<Catalog['pick']>>>,
  description: string,
  owns: () => boolean,
  current: () => boolean,
  clear: () => void,
  onUnsupported?: () => void,
) {
  if (!choice.read || !choice.holdRevision) {
    choice
      .recheck()
      .catch(() => false)
      .then(ok => {
        if (!ok && owns()) clear();
      });
    return;
  }
  const text = store
    .getSnapshot()
    .sessions.find(s => s.id === id)
    ?.draft.trim();
  if (!text) return;
  const ready = () =>
    owns() &&
    current() &&
    !ticket.sending &&
    store
      .getSnapshot()
      .sessions.find(s => s.id === id)
      ?.draft.trim() === text;
  runWithOrdinaryStockAttachment(ready, onUnsupported, stockVeto => {
    const controller = new AbortController();
    const invalidate = () => controller.abort();
    stockVeto?.addEventListener('abort', invalidate, { once: true });
    ticket.sending = controller;
    const send = entryIntentSender(store, id, onSend, 'composer');
    return store
      .send(id, async (question, history, signal, observer) => {
        const isCurrent = () =>
          owns() && !signal?.aborted && !controller.signal.aborted && current();
        if (
          question !== text ||
          !isCurrent() ||
          !(await choice.recheck()) ||
          !isCurrent()
        )
          return { status: 'unavailable' };
        return send(question, history, signal, {
          ...observer,
          selectedMaterial: {
            signal: controller.signal,
            isCurrent,
            holdRevision: choice.holdRevision,
            read: choice.read,
            identity: choice.identity,
            confirm: (recipient, abort) =>
              confirmSelectedSource(description, recipient, abort),
          },
        });
      })
      .finally(() => {
        stockVeto?.removeEventListener('abort', invalidate);
        if (owns()) clear();
      })
      .catch(() => {});
  });
}
