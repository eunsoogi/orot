import { savedReportDocumentNoticeSql } from './reportDocumentNotices';
import { evidenceSourceCount } from '../ragConversation/evidenceSourceCount';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { readOverviewPossibilityOriginal } from '../conversationTools/overviewPossibilityOriginal';
import { readPossibilityOriginal } from '../conversationTools/possibilityOriginalReceipt';
import { assertConversationArtifactCurrent } from './conversationArtifactFreshness';
import { savedReportAccessWithdrawn } from './savedReportDisplayAccess';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import { acquireIndependentReadEpoch } from './protectedReadEpoch';
import {
  createReadOnlyPeriodValidation,
  type ReadOnlyPeriodValidation,
} from './readOnlyPeriodValidation';

export type ConversationPossibilityOriginalInput = Readonly<{
  artifactId: string;
  createdAt: string;
  lease: Readonly<{ id: string; version: number }>;
  current: () => boolean;
  confirmProtected: () => Promise<boolean | null>;
  /** When true, storage or epoch failures throw so callers can report unavailable instead of missing. */
  propagateErrors?: boolean;
}>;

const ownedRow = (
  marker: boolean,
) => `SELECT a.result_json AS raw, r.question AS checkpoint_question, s.generation AS generation,
  ${marker ? savedReportDocumentNoticeSql('a.id') : '0'} AS new_document
  FROM conversation_completions c
  JOIN conversation_artifacts a ON a.id=c.message_id AND a.session_id=c.session_id
  JOIN conversation_requests r ON r.id=c.request_id AND r.session_id=a.session_id
  JOIN conversation_artifact_sessions s ON s.id=r.session_id AND s.version=r.session_version AND s.hidden=0
  JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
  WHERE a.id=? AND s.id=? AND s.version=? AND a.created_at=?
    AND c.request_id=a.id AND r.created_at=a.created_at
    AND r.status='completed' AND r.input_json IS NULL AND r.interruption_reason IS NULL
    AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=s.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts x WHERE x.id=a.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents x WHERE x.id=a.id)`;

/** Shared exact SQL/content proof; callers provide their own read or write fence. */
export async function selectConversationPossibilityOriginal(
  tx: SqlExecutor,
  database: SqlDatabase,
  stamp: Pick<
    ConversationPossibilityOriginalInput,
    'artifactId' | 'createdAt' | 'lease'
  >,
  current: () => boolean,
  validate: ReadOnlyPeriodValidation,
  presentation: 'strict' | 'overview' | 'saved' = 'strict',
) {
  const {
    artifactId,
    createdAt,
    lease: { id: sessionId, version },
  } = stamp;
  if (!current()) return null;
  const { rows } = await tx.execute(ownedRow(presentation !== 'strict'), [
    artifactId,
    sessionId,
    version,
    createdAt,
  ]);
  const raw = rows[0]?.raw;
  if (!current() || rows.length !== 1 || typeof raw !== 'string') return null;
  const original = decodeConversationArtifact(raw);
  if (
    original?.entryIntent !== 'possibilities' ||
    original.possibilityConversationOnly ||
    original.status !== 'complete' ||
    original.id !== artifactId ||
    original.sessionId !== sessionId ||
    original.createdAt !== createdAt ||
    original.healthSummary ||
    original.dailyReport ||
    original.visitQuestions
  )
    return null;
  // Evidence shape is a save-time rule. Strict reads, whose result feeds
  // tools and new answers, keep it; At a Glance and saved surfaces show an
  // older build's report as saved, whatever sources it cited (#3150).
  const personalOnly = original.sources.every(
    source => source.reference.sourceKind === 'personal_record',
  );
  if (
    presentation === 'strict' &&
    (!original.sources.length ||
      !original.citations?.length ||
      original.citations.some(
        reference => reference.sourceKind !== 'personal_record',
      ))
  )
    return null;
  const result =
    presentation === 'overview' && original.possibilityOverviewOriginal
      ? readOverviewPossibilityOriginal(
          original.possibilityOverviewOriginal,
          original.answer,
          original.sources,
          original.citations,
        )
      : personalOnly
        ? readPossibilityOriginal(original.possibilityOriginal, original.answer)
        : undefined;
  // Only Overview can restore a pre-receipt structured report. An invalid
  // existing receipt can never fall back to the answer text.
  const legacyOverview =
    presentation === 'overview' &&
    original.possibilityOriginal === undefined &&
    original.possibilityOverviewOriginal === undefined &&
    original.question === rows[0]?.checkpoint_question;
  if (!result && !legacyOverview) return null;
  // Saved surfaces show the report exactly as committed: its content and
  // evidence were validated when it was saved. Deletion, Hide and removal
  // still apply as access. Only strict reads, whose result feeds tools,
  // bookmarks and new answers, revalidate the evidence.
  if (presentation !== 'strict') {
    if (await savedReportAccessWithdrawn(tx, original.id)) return null;
  } else
    await assertConversationArtifactCurrent(
      tx,
      database,
      original,
      false,
      validate,
    );
  return current()
    ? {
        raw,
        original,
        result,
        generation: rows[0]?.generation,
        ...(rows[0]?.new_document === 1
          ? { newDocumentAvailable: true as const }
          : {}),
      }
    : null;
}

const interruptedBookmarkRead = () =>
  new Error('The bookmarked report could not be read as one state.');

/** With `requireReference` the reader belongs to a bookmark: a failed or cut
 * short read throws there, and only an unavailable original gives null. */
export function createConversationPossibilityOriginalReader(
  database: SqlDatabase,
  isCurrentDatabase: (owner: SqlDatabase) => boolean = () => false,
  requireReference?: (
    tx: SqlExecutor,
    input: ConversationPossibilityOriginalInput,
  ) => Promise<boolean>,
  savedDisplay = false,
) {
  return async function read(input: ConversationPossibilityOriginalInput) {
    const {
      artifactId,
      createdAt,
      current: callerCurrent,
      confirmProtected,
    } = input;
    const { id: sessionId, version } = input.lease;
    const throwOnError = Boolean(requireReference || input.propagateErrors);
    const epoch = acquireIndependentReadEpoch(database);
    if (!epoch) {
      if (throwOnError) throw interruptedBookmarkRead();
      return null;
    }
    const current = () =>
      callerCurrent() && isCurrentDatabase(database) && epoch.current();
    const selected = async () => {
      const holder: {
        value: Awaited<
          ReturnType<typeof selectConversationPossibilityOriginal>
        >;
      } = {
        value: null,
      };
      await database.transaction(async tx => {
        // For bookmarked reads, both protected selections recheck the identity link.
        if (requireReference && !(await requireReference(tx, input))) return;
        holder.value = await selectConversationPossibilityOriginal(
          tx,
          database,
          { artifactId, createdAt, lease: { id: sessionId, version } },
          current,
          createReadOnlyPeriodValidation(tx),
          savedDisplay ? 'saved' : 'strict',
        );
      });
      const value = current() ? holder.value : null;
      // Display-only: every returned result, on each read path, carries the
      // distinct stored citations behind this report's evidence.
      return (
        value && {
          ...value,
          result: value.result && {
            ...value.result,
            citationCount: evidenceSourceCount(value.original.citations ?? []),
          },
        }
      );
    };
    try {
      if (!current() || (await confirmProtected()) !== true || !current()) {
        if (input.propagateErrors) throw interruptedBookmarkRead();
        return null;
      }
      const first = await selected();
      // A saved display reads the committed row once; strict readers compare
      // a second protected selection before reusing the result. Both build
      // the result below, so display-only fields apply to each.
      if (!savedDisplay && (!first || (await confirmProtected()) !== true))
        return null;
      const last = savedDisplay || !current() ? first : await selected();
      if (throwOnError && !epoch.current()) throw interruptedBookmarkRead();
      if (!last?.result || last.raw !== first?.raw || !current()) return null;
      return {
        ...last.result,
        ...(savedDisplay
          ? {
              savedArtifact: last.original,
              ...(last.newDocumentAvailable
                ? { newDocumentAvailable: true as const }
                : {}),
            }
          : {}),
      };
    } catch (error) {
      // Callers that distinguish failed reads from missing originals rethrow.
      if (throwOnError) throw error;
      return null;
    } finally {
      epoch.dispose();
    }
  };
}
