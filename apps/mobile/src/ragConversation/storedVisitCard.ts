import { t } from '../i18n';
import { savedAnswerText } from '../routes/overview/healthPatternWeekpartRule';
import {
  archivedVisitBookmarkAppointment,
  type ArchivedVisitBookmarkMarker,
} from '../storage/archivedVisitBookmarkIdentity';
import type { SavedHistoryDisplayRow } from './conversationSavedHistoryDisplay';
import type { ConversationSession } from './conversationSessionTypes';

type AnswerRow = Extract<SavedHistoryDisplayRow, { kind: 'answer' }>;

/** The text of a stored answer as it is drawn and copied; the stored row stays.
 * A visit answer starts with a sentence of the app that offers to select and
 * save, which its card for reading only cannot do. Only that opening of an
 * answer with such a card is left out: the notices below it stay, and so does
 * the same sentence where a person or a model wrote it. */
export function storedAnswerDisplayText(row: AnswerRow) {
  const text = savedAnswerText(row);
  if (!row.archivedVisitBookmark || row.partial || row.directPhoto) return text;
  const ready = t('visitQuestions.conversation.answer.ready');
  if (text === ready) return '';
  const opening = `${ready}\n\n`;
  return text.startsWith(opening) ? text.slice(opening.length) : text;
}

/** The stored turn of a card for reading only, when it is the newest card of
 * its visit. Pages load newest first, so a newer stored card is always loaded,
 * and a live card is newer than every stored one. */
export function newestStoredVisitTurn(
  session: ConversationSession | undefined,
  marker: ArchivedVisitBookmarkMarker | undefined,
) {
  const appointmentId = marker && archivedVisitBookmarkAppointment(marker);
  if (!session || !appointmentId) return undefined;
  const rows = session.joinedHistory
    ? session.joinedHistory.flatMap(({ entry }) =>
        entry.kind === 'turn' ? [entry.row] : [],
      )
    : (session.savedHistoryDisplay ?? []).map(item => item.row);
  const newest = rows
    .reverse()
    .find(
      row =>
        row.kind === 'answer' &&
        row.archivedVisitBookmark &&
        archivedVisitBookmarkAppointment(row.archivedVisitBookmark) ===
          appointmentId,
    );
  if (
    newest?.kind !== 'answer' ||
    newest.archivedVisitBookmark !== marker ||
    session.messages.some(
      message => message.visitQuestions?.appointment.id === appointmentId,
    )
  )
    return undefined;
  return { id: newest.id, question: newest.question, appointmentId };
}
