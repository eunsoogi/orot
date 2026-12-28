import { notifyCommittedAgentMemoryVisibility } from './agentMemoryVisibilityEvents';
import {
  notesOnSameSubject,
  replaceOlderNotes,
} from './conversationNoteSubject';
import { enqueueManualHistoryMemory } from './userStatementMemoryJobs';
import { hasCurrentOrdinaryMemoryRepeat } from './ordinaryConversationMemoryRepeat';
import { createManualHistoryEntry } from '@orot/domain';
import {
  autoLocalConversationMemoryIdPrefix,
  insertManualHistoryEntry,
  type SqlDatabase,
} from '@orot/storage';
import { isAuthoredRoutineMemoryStatement } from '../memory/authoredRoutineMemory';
import { isProactiveMemoryStatement } from '../memory/userStatementMemory';
import {
  validateAuthoredRoutineSpan,
  validateReplyPreferenceSpan,
} from '../ragConversation/authoredReplyPreferenceSpan';
import {
  readOrdinaryConversationMemoryEnrollment,
  matchesOrdinaryConversationMemoryEnrollment,
  type LocalConversationMemoryScope,
} from './ordinaryConversationMemoryEnrollment';
import {
  hasOrdinaryConversationCompletedSource,
  type OrdinaryConversationCompletionIdentity,
} from './ordinaryConversationMemoryCompletion';

export interface CapturedOrdinaryConversationMemory {
  readonly database: SqlDatabase;
  readonly generation: number;
  readonly scope?: LocalConversationMemoryScope;
  readonly deviceEpoch: string;
  isCurrent(): boolean;
}

/** Optional local note for one fresh authored completion. A model may only
 * propose; the note text comes exclusively from the exact authored request. */
export async function saveOrdinaryConversationMemoryNote(
  captured: CapturedOrdinaryConversationMemory,
  source: OrdinaryConversationCompletionIdentity,
  proposed: boolean,
  attemptIsCurrent: () => boolean,
): Promise<boolean> {
  const isCurrent = () => attemptIsCurrent() && captured.isCurrent();
  const scope = captured.scope ?? 'reply-preferences';
  // Possibilities follow-ups use the same grants. The exact retained mode,
  // along with the full original request and completion, is rechecked in SQL.
  const spanEntryAllowed =
    source.entryIntent === undefined || source.entryIntent === 'possibilities';
  let authored: string | undefined;
  if (
    source.replyPreferenceSpan !== undefined &&
    source.authoredRoutineSpan !== undefined
  )
    return false;
  if (source.authoredRoutineSpan !== undefined) {
    if (scope === 'authored-routine' && spanEntryAllowed)
      authored = validateAuthoredRoutineSpan(
        source.question,
        source.authoredRoutineSpan,
      );
  } else if (source.replyPreferenceSpan !== undefined) {
    // Match the whole original at the completion boundary, then retain only
    // this exact user-authored span. The model never supplies substitute text.
    if (scope === 'reply-preferences' && spanEntryAllowed)
      authored = validateReplyPreferenceSpan(
        source.question,
        source.replyPreferenceSpan,
      );
  } else if (
    scope === 'reply-preferences'
      ? isProactiveMemoryStatement(source.question)
      : scope === 'authored-routine' &&
        isAuthoredRoutineMemoryStatement(source.question)
  ) {
    authored = source.question;
  }
  if (!proposed || !isCurrent() || authored === undefined) return false;

  let saved = false;
  let replaced = false;
  await captured.database.transaction(async tx => {
    const allowed = async () => {
      if (!isCurrent()) return false;
      const receipt = await readOrdinaryConversationMemoryEnrollment(tx, scope);
      return (
        receipt.generation === captured.generation &&
        matchesOrdinaryConversationMemoryEnrollment(
          receipt,
          captured.deviceEpoch,
        ) &&
        (await hasOrdinaryConversationCompletedSource(tx, source)) &&
        isCurrent()
      );
    };
    if (!(await allowed()) || !isCurrent()) return;
    const existing = await tx.execute(
      'SELECT request_id FROM ordinary_conversation_memory_notes WHERE request_id = ?',
      [source.requestId],
    );
    // A deleted or edited note is never reconstructed from historical text.
    if (existing.rows.length || !isCurrent()) return;
    if (
      (await hasCurrentOrdinaryMemoryRepeat(tx, source, authored)) ||
      !isCurrent()
    )
      return;
    const id = autoLocalConversationMemoryIdPrefix + source.requestId;
    const entry = createManualHistoryEntry({
      id,
      kind: 'note',
      title: '대화에서 기억한 내용',
      details: authored,
      effectiveDate: { status: 'unknown' },
      recordedAt: source.createdAt,
    });
    // A late save of an earlier statement cannot replace what was said since.
    const current = await notesOnSameSubject(tx, entry);
    if (
      current.some(
        note => Date.parse(note.recordedAt) > Date.parse(entry.recordedAt),
      )
    )
      return;
    replaced = await replaceOlderNotes(tx, entry);
    await insertManualHistoryEntry(tx, entry);
    await enqueueManualHistoryMemory(tx, id);
    await tx.execute(
      'INSERT INTO ordinary_conversation_memory_notes VALUES (?, ?, ?)',
      [source.requestId, source.sessionId, id],
    );
    if (!(await allowed()) || !isCurrent())
      throw new Error('Automatic local memory owner changed.');
    // The final live fence and native commit must run in the same continuation.
    tx.commit();
    saved = true;
  });
  if (saved && replaced)
    notifyCommittedAgentMemoryVisibility(captured.database);
  return saved;
}
