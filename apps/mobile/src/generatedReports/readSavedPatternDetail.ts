import type { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import type { GeneratedReportRow } from './types';
import { t } from '../i18n';

/** Use the same saved projection as Conversation. In particular, later edits to
 * the measurements can retire citations but never recompute the comparison. */
export async function readSavedPatternDetail(
  storage: ReturnType<typeof createConversationArtifactStorage>,
  row: GeneratedReportRow,
  sessionId: string,
  sessionVersion: number,
  current: () => boolean,
) {
  const read = () =>
    storage.readSessionPresentationMany(sessionId, sessionVersion, [row.id]);
  let result: Awaited<ReturnType<typeof read>>;
  try {
    result = await read();
  } catch (error) {
    if (
      !current() ||
      (await storage.activeSessionVersion(sessionId)) !== sessionVersion
    )
      return null;
    throw error;
  }
  if (!current()) return null;
  const [saved] = result;
  if (!saved) {
    // A retired session does not gain an unavailable-detail surface.
    if (
      (await storage.activeSessionVersion(sessionId)) !== sessionVersion ||
      !current()
    )
      return null;
    return {
      paragraphs: [],
      savedReportCreatedAt: row.createdAt,
      warning: t('healthPatterns.savedUnavailable'),
    };
  }
  if (
    saved.status !== 'complete' ||
    saved.id !== row.id ||
    saved.createdAt !== row.createdAt ||
    saved.sessionId !== sessionId ||
    !saved.healthPattern
  )
    return null;
  return {
    healthPattern: saved.healthPattern,
    paragraphs: [],
    savedReportCreatedAt: saved.createdAt,
    ...(saved.savedCitations?.length
      ? {
          conversationSources: {
            target: {
              sessionId,
              sessionVersion,
              turnId: saved.id,
              createdAt: saved.createdAt,
            },
            citations: saved.savedCitations,
          },
        }
      : {}),
  };
}
