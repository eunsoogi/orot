import { TimestampSchema } from '@orot/domain';
import {
  encounterCanonical,
  encounterReferences,
  requireEncounterActive,
  validateEncounterApproval,
  validateEncounterCandidates,
} from '@orot/agent-runtime';
import type { EncounterApproval, EncounterPending } from '@orot/agent-runtime';
import type { RecordRepository } from '@orot/storage';
import { ownedTransactionCommit } from '../../storage/guardedRecordTransaction';
import { readLongTranscriptReview } from './longTranscriptReviewRead';
import { validateLongEncounterCandidates } from './validateLongEncounterCandidates';
import { readEncounterTranscript } from './transcript';
import { encounterConflicts } from './conflicts';
import { requireCurrentEncounterReviewSession } from './reviewSession';
import {
  encounterApprovalRecords,
  requireCommittedEncounterProjection,
} from './encounterApprovalRecords';
import {
  encounterApprovalReceiptKey,
  readEncounterApprovalReceipt,
} from './encounterApprovalReceipt';

/** Receipt and records commit together. A replay after a checkpoint-write failure returns the same IDs without another write. */
export async function persistEncounterApproval(
  repository: RecordRepository,
  pending: EncounterPending,
  approval: EncounterApproval,
  signal: AbortSignal,
  requireCurrentSession = false,
  readLong?: typeof readLongTranscriptReview,
  reviewIsCurrent?: () => boolean,
): Promise<string[]> {
  validateEncounterApproval(pending, approval);
  if (approval.decision !== 'approve')
    throw new Error('An explicit approval is required.');
  if (readLong && (!requireCurrentSession || !reviewIsCurrent))
    throw new Error('Long encounter writes require the owning review.');
  const reviewedAt = TimestampSchema.parse(approval.reviewedAt);
  const reviewedApproval = { ...approval, pending, reviewedAt };
  // A completed remote page does not grant Save authority after its review owner retires.
  const checkCurrent = () => {
    requireEncounterActive(signal);
    if (reviewIsCurrent?.() === false)
      throw new Error('Encounter review authority changed.');
  };
  return repository.transaction(async (writer, sql) => {
    checkCurrent();
    if (!sql)
      throw new Error('Encounter writes require a canonical SQL transaction.');
    const commit = readLong ? ownedTransactionCommit(sql) : undefined;
    if (readLong && !commit)
      throw new Error('Long encounter writes require an owned transaction.');
    // End the exact native transaction while this callback still owns it.
    // Returning first would move COMMIT after the last in-process owner check.
    const seal = () => (commit ? commit(checkCurrent) : checkCurrent());
    if (requireCurrentSession)
      await requireCurrentEncounterReviewSession(
        sql,
        pending.sourceId,
        pending.threadId,
      );
    const transcript = readLong
      ? await readLong(writer, sql, pending, checkCurrent)
      : await readEncounterTranscript(writer, sql, pending.sourceId);
    if (
      !readLong &&
      encounterCanonical(encounterReferences(transcript)) !==
        encounterCanonical(pending.segments)
    )
      throw new Error('Transcript changed before approval could commit.');
    const validateCandidates =
      readLong === readLongTranscriptReview
        ? validateLongEncounterCandidates
        : validateEncounterCandidates;
    validateCandidates(pending.candidates, transcript);
    validateCandidates(approval.candidates, transcript);
    const receiptKey = encounterApprovalReceiptKey(pending.threadId);
    const saved = await readEncounterApprovalReceipt(sql, pending.threadId);
    const approvedValue = encounterCanonical(approval);
    if (saved) {
      if (
        saved.sourceId !== pending.sourceId ||
        saved.approval !== approvedValue
      )
        throw new Error(
          'This encounter already has a different committed approval.',
        );
      // Do not resurrect records removed after confirmation, even if a stale checkpoint is replayed.
      if (readLong) {
        await requireCommittedEncounterProjection(
          writer,
          reviewedApproval,
          transcript,
          saved.recordIds,
          checkCurrent,
        );
      } else {
        for (const id of saved.recordIds)
          if (!(await writer.get('health_observation', id)))
            throw new Error('A confirmed encounter record was removed.');
      }
      seal();
      return saved.recordIds;
    }
    if (
      encounterCanonical(
        await encounterConflicts(writer, pending.candidates),
      ) !== encounterCanonical(pending.conflicts)
    )
      throw new Error('Conflicts changed; obtain a new review snapshot.');
    // Edits cannot silently introduce a conflict that was absent from the approved preview.
    const selectedConflicts = pending.conflicts.filter(conflict =>
      approval.candidates.some(
        candidate => candidate.id === conflict.candidateId,
      ),
    );
    if (
      encounterCanonical(
        await encounterConflicts(writer, approval.candidates),
      ) !== encounterCanonical(selectedConflicts)
    )
      throw new Error('Edited candidates require a new conflict review.');
    const recordIds: string[] = [];
    for (const candidate of approval.candidates) {
      const { observation, spans } = encounterApprovalRecords(
        reviewedApproval,
        candidate,
        transcript,
      );
      if (await writer.get('health_observation', observation.id))
        throw new Error('Encounter record identity already exists.');
      for (const span of spans) {
        if (await writer.get('evidence_span', span.id))
          throw new Error('Evidence identity already exists.');
        await writer.put('evidence_span', span);
      }
      await writer.put('health_observation', observation);
      recordIds.push(observation.id);
    }
    if (readLong) await readLong(writer, sql, pending, checkCurrent);
    await writer.putSyncCheckpoint({
      key: receiptKey,
      value: JSON.stringify({
        sourceId: pending.sourceId,
        approval: approvedValue,
        recordIds,
      }),
      updatedAt: reviewedAt,
    });
    seal();
    return recordIds;
  });
}
