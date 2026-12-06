import type { SqlDatabase, SqlExecutor, SqlValue } from '@orot/storage';
import { parsePossibilityConversationReport } from '../ragConversation/conversationReportTemplate';
import { selectConversationPossibilityOriginal } from '../storage/readConversationPossibilityOriginal';
import { createReadOnlyPeriodValidation } from '../storage/readOnlyPeriodValidation';
import {
  projectConversationPossibility,
  projectTypedPossibilityReport,
} from './conversationReportEvidence';

/** How many newest candidates At a Glance tries before it shows none. */
export const overviewPossibilityCandidateLimit = 16;

type Candidate = Readonly<Record<string, SqlValue>>;
type Original = Awaited<
  ReturnType<typeof selectConversationPossibilityOriginal>
>;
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
  // A report in the template wins; else the newest saved answer, as text.
  let text: { lease: Lease; value: NonNullable<Original> } | undefined;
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
    if (!value) continue;
    const report = value.result
      ? projectTypedPossibilityReport(value.result)
      : parsePossibilityConversationReport(value.original.answer);
    if (report) return { lease, value };
    text ??= { lease, value };
  }
  return text;
}

/** An older build's saved possibility answer outside the report template,
 * shown exactly as saved (#3150), like the conversation history does. */
export function savedPossibilityText(
  answer: string,
  possibilityOriginalCurrent?: () => boolean,
): ReturnType<typeof projectConversationPossibility> {
  return {
    paragraphs: [answer],
    ...(possibilityOriginalCurrent ? { possibilityOriginalCurrent } : {}),
  };
}
