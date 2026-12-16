import { t } from '../i18n';
import { rememberSavedReport } from '../storage/savedReportIdentity';
import type { SqlDatabase, SqlExecutor, SqlValue } from '@orot/storage';
import { savedPossibilityNarrativeParts } from '../ragConversation/savedPossibilityNarrativeParts';
import { selectConversationPossibilityOriginal } from '../storage/readConversationPossibilityOriginal';
import { createReadOnlyPeriodValidation } from '../storage/readOnlyPeriodValidation';
import {
  projectSavedPossibilitySources,
  projectConversationPossibility,
} from './conversationReportEvidence';

/** How many newest candidates At a Glance tries before it shows none. */
export const overviewPossibilityCandidateLimit = 16;

type Candidate = Readonly<Record<string, SqlValue>>;
type Lease = Readonly<{ id: string; version: number }>;

/** #3150: the newest candidate an older build saved can still fail the
 * session-scoped display read (no completed request row, a receipt this
 * build cannot decode, a withdrawn source). At a Glance then shows the next
 * newest saved report instead of failing. The display read itself is
 * unchanged: saved reports are shown as committed, with no revalidation. */
export async function firstDisplayablePossibility(
  tx: SqlExecutor,
  database: SqlDatabase,
  candidates: readonly Candidate[],
  current: () => boolean,
) {
  // The newest report the display read accepts wins, in the template or,
  // as an older build saved it, as text (#3150). An older report in the
  // template never hides a newer one.
  for (const row of candidates) {
    const { id, created_at: createdAt, session_id: sessionId, version } = row;
    if (
      typeof id !== 'string' ||
      typeof createdAt !== 'string' ||
      typeof sessionId !== 'string' ||
      typeof version !== 'number' ||
      !Number.isSafeInteger(version)
    )
      continue;
    const lease: Lease = { id: sessionId, version };
    const value = await selectConversationPossibilityOriginal(
      tx,
      database,
      { artifactId: id, createdAt, lease },
      current,
      createReadOnlyPeriodValidation(tx),
      'overview',
    );
    if (!current()) return undefined;
    if (value) return { lease, value };
  }
  return undefined;
}

/** An older build's saved possibility answer outside the report template,
 * shown exactly as saved (#3150), like the conversation history does, with
 * its saved citations through the same archived handler as a report in the
 * template. */
export function savedPossibilityText(
  saved: Parameters<typeof projectSavedPossibilitySources>[0],
  sessionVersion: number,
  possibilityOriginalCurrent?: () => boolean,
): ReturnType<typeof projectConversationPossibility> {
  return {
    paragraphs: [saved.answer],
    savedReportCreatedAt: saved.createdAt,
    ...(savedPossibilityNarrativeParts(saved.answer)
      ? { savedPossibilityNarrative: true }
      : {}),
    ...(possibilityOriginalCurrent ? { possibilityOriginalCurrent } : {}),
    ...projectSavedPossibilitySources(saved, sessionVersion),
  };
}

export function presentPossibility(
  database: SqlDatabase,
  lease: Lease,
  original: Parameters<typeof projectConversationPossibility>[0],
  report:
    Parameters<typeof projectConversationPossibility>[2] | null | undefined,
  current: () => boolean,
  generation: unknown,
  newDocumentAvailable = false,
  archivedPossibilityPhotos?: ReturnType<
    typeof projectConversationPossibility
  >['archivedPossibilityPhotos'],
) {
  const display = report
    ? projectConversationPossibility(original, lease.version, report, current)
    : savedPossibilityText(original, lease.version, current);
  const notified = newDocumentAvailable
    ? {
        ...display,
        documentNotices: [
          ...(display.documentNotices ?? []),
          t('medicalDocument.examDate.newReportDocument'),
        ],
      }
    : display;
  const detail = archivedPossibilityPhotos
    ? { ...notified, archivedPossibilityPhotos }
    : notified;
  if (typeof generation === 'number')
    rememberSavedReport(detail, {
      database,
      kind: 'possibilities',
      id: original.id,
      createdAt: original.createdAt,
      version: JSON.stringify([lease.id, lease.version, generation]),
    });
  return detail;
}
