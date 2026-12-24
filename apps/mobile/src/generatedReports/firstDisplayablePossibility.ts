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
import {
  possibilityCandidatePage,
  selectPossibilityCandidates,
} from './selectPossibilityCandidates';

type Candidate = Readonly<Record<string, SqlValue>>;
type Lease = Readonly<{ id: string; version: number }>;

/** #3150: the newest candidate an older build saved can still fail the
 * session-scoped display read (no completed request row, a receipt this
 * build cannot decode, a withdrawn source). At a Glance then shows the next
 * newest saved report instead of failing, however many cannot be read. The
 * display read itself is unchanged: saved reports are shown as committed, with
 * no revalidation. */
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

/** Read page by page, newest first, until a report can be shown or no candidate
 * is left. `exists` tells saved reports that cannot be shown from none. */
export async function newestDisplayablePossibility(
  tx: SqlExecutor,
  database: SqlDatabase,
  lease: Lease | undefined,
  current: () => boolean,
) {
  let after: Candidate | undefined;
  for (;;) {
    const page = await selectPossibilityCandidates(
      tx,
      lease,
      'overview',
      after,
    );
    const found = await firstDisplayablePossibility(
      tx,
      database,
      page,
      current,
    );
    const exists = after !== undefined || page.length > 0;
    if (found || !current() || page.length < possibilityCandidatePage)
      return { found, exists };
    after = page.at(-1);
  }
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
