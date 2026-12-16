import type { SavedSessionTitle } from '../storage/conversationSessionTitles';
import { t } from '../i18n';
import { getRagConversationCopy } from './copy';
import type {
  ConversationSession,
  ConversationSessionOptions,
  ConversationSnapshot,
} from './conversationSessionTypes';

/** The title a saved conversation shows in History and once open. */
export function savedSessionTitleText(title: SavedSessionTitle | undefined) {
  if (title?.kind === 'question') return title.text;
  if (title?.kind === 'photo') return t('ragConversation.photo.message');
  return getRagConversationCopy().newConversation;
}

/** Re-read saved titles after storage changed, so a deleted or withdrawn
 * question never stays as the title of a listed or open conversation. */
export function createSavedTitleRefresh(input: {
  options: ConversationSessionOptions;
  snapshot: () => ConversationSnapshot;
  update: (id: number, change: Partial<ConversationSession>) => void;
  valid: () => boolean;
}) {
  const { options, snapshot } = input;
  const durable = (session: ConversationSession) =>
    session.listed ?? options.retention?.activeLease?.(session.id) ?? null;
  return async (only?: number) => {
    const read = options.readSessionTitles;
    if (!read) return;
    const targets = snapshot().sessions.flatMap(session => {
      const owner =
        only === undefined || session.id === only ? durable(session) : null;
      return owner ? [{ local: session.id, owner }] : [];
    });
    for (let start = 0; start < targets.length; start += 50) {
      const chunk = targets.slice(start, start + 50);
      const titles = await read(chunk.map(item => item.owner)).catch(
        () => null,
      );
      if (!input.valid()) return;
      if (!titles) continue;
      for (const { local, owner } of chunk) {
        const session = snapshot().sessions.find(item => item.id === local);
        const current = session && durable(session);
        if (
          !session ||
          current?.id !== owner.id ||
          current.version !== owner.version
        )
          continue;
        const saved = titles.get(owner.id);
        // A live question that is not saved yet keeps the title it gave.
        if (!saved && session.messages.length) continue;
        const title = savedSessionTitleText(saved);
        if (title !== session.title) input.update(local, { title });
      }
    }
  };
}
