import { TimestampSchema } from '@orot/domain';
import {
  encounterCanonical,
  requireEncounterActive,
  validateEncounterApproval,
} from '@orot/agent-runtime';
import type { EncounterApproval } from '@orot/agent-runtime';
import type { RecordRepository, SqlDatabase } from '@orot/storage';
import { captureIndependentReadRevision } from '../../storage/protectedReadRevision';
import { encounterApprovalRecords } from './encounterApprovalRecords';
import { readEncounterApprovalReceipt } from './encounterApprovalReceipt';
import { readLongTranscriptReview } from './longTranscriptReviewRead';
import { requireCurrentEncounterReviewSession } from './reviewSession';
import { validateLongEncounterCandidates } from './validateLongEncounterCandidates';

/** A long review saves directly, without a LangGraph snapshot. Reopen only
 * that committed local receipt; do not obtain or reuse any inference consent. */
export async function readSavedLongEncounter(input: {
  repository: RecordRepository;
  database: SqlDatabase;
  sourceId: string;
  threadId: string;
  signal: AbortSignal;
}): Promise<string[] | undefined> {
  const { repository, database, sourceId, threadId, signal } = input;
  const active = () => requireEncounterActive(signal);
  active();
  // A second connection can commit while the protected snapshot settles.
  // The version and owner revision cover external and same-connection writes.
  const revision = captureIndependentReadRevision(database);
  if (!revision) return;
  const version = async () =>
    (await database.execute('PRAGMA data_version')).rows[0]?.data_version;
  const before = await version();
  if (typeof before !== 'number' || !revision.current()) return;
  const result = await repository.transaction(async (writer, sql) => {
    active();
    if (!sql) throw new Error('Canonical storage required.');
    await requireCurrentEncounterReviewSession(sql, sourceId, threadId);
    const receipt = await readEncounterApprovalReceipt(sql, threadId);
    if (!receipt) return;
    const approval = parseSavedApproval(receipt.approval);
    const { pending } = approval;
    if (
      receipt.sourceId !== sourceId ||
      pending.sourceId !== sourceId ||
      pending.threadId !== threadId ||
      approval.candidates.length !== receipt.recordIds.length
    )
      throw new Error('Encounter approval identity changed.');
    // This also checks the source-deletion marker and the entire current
    // transcript revision, without loading text for unrelated segments.
    const transcript = await readLongTranscriptReview(
      writer,
      sql,
      pending,
      active,
    );
    validateLongEncounterCandidates(pending.candidates, transcript);
    validateLongEncounterCandidates(approval.candidates, transcript);
    for (const [index, candidate] of approval.candidates.entries()) {
      active();
      const { observation, spans } = encounterApprovalRecords(
        approval,
        candidate,
        transcript,
      );
      if (
        observation.id !== receipt.recordIds[index] ||
        encounterCanonical(
          await writer.get('health_observation', observation.id),
        ) !== encounterCanonical(observation)
      )
        throw new Error('A committed encounter record changed or was removed.');
      for (const span of spans) {
        active();
        if (
          encounterCanonical(await writer.get('evidence_span', span.id)) !==
          encounterCanonical(span)
        )
          throw new Error(
            'A committed encounter evidence span changed or was removed.',
          );
      }
    }
    active();
    return receipt.recordIds;
  });
  active();
  if (!result) return;
  const after = await version();
  active();
  if (before === after && revision.current()) return result;
}

function parseSavedApproval(serialized: string): EncounterApproval {
  try {
    const approval = JSON.parse(serialized) as EncounterApproval;
    if (
      approval.decision !== 'approve' ||
      !approval.candidates.length ||
      encounterCanonical(approval) !== serialized
    )
      throw new Error('No selected approval.');
    validateEncounterApproval(approval.pending, approval);
    return {
      ...approval,
      reviewedAt: TimestampSchema.parse(approval.reviewedAt),
    };
  } catch {
    throw new Error('Encounter committed approval is unavailable.');
  }
}
