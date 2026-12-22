import { confirmSelectedSource } from './confirmSelectedSource';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type { ConversationSessions } from './conversationSessionTypes';
import { entryIntentSender } from './entryIntentSender';
import type { PinnedHealthRecords } from './pinHealthRecords';

/** Sends one question with the pinned rows. Resolves true once a model has
 * replied; any refusal before that leaves the draft and the choice in place. */
export async function sendSelectedHealthRecords(input: {
  readonly store: ConversationSessions;
  readonly id: number;
  readonly text: string;
  readonly onSend: ConversationScreenProps['onSend'];
  readonly pin: PinnedHealthRecords;
  readonly label: string;
  readonly signal: AbortSignal;
  readonly current: () => boolean;
}): Promise<boolean> {
  const { store, id, text, onSend, pin, label, current } = input;
  const send = entryIntentSender(store, id, onSend, 'composer');
  let replied = false;
  await store.send(id, async (question, history, signal, observer) => {
    const isCurrent = () =>
      !signal?.aborted && !input.signal.aborted && current();
    if (question !== text || !isCurrent()) return { status: 'unavailable' };
    const witness = await pin.hold();
    const held = witness?.current();
    witness?.dispose();
    if (!held || !isCurrent()) return { status: 'unavailable' };
    const outcome = await send(question, history, signal, {
      ...observer,
      selectedHealthRecords: {
        records: pin.records,
        signal: input.signal,
        isCurrent,
        holdRevision: pin.hold,
        confirm: confirmSelectedSource.bind(null, label),
      },
    });
    replied = outcome.status !== 'failure' && outcome.status !== 'unavailable';
    return outcome;
  });
  return replied;
}
