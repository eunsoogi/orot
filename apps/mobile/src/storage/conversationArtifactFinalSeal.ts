import type { SqlTransaction } from '@orot/storage';
import type { ConversationArtifact } from './conversationArtifactTypes';
import { assertConversationNotCancelled } from './conversationArtifactCancellation';
import { assertPossibilityPhotoAttestationCurrent } from './possibilityPhotoAttestationCurrent';
import { commitConversationRequest } from './conversationRequestStorage';
import { proveFinalTypedEvidence } from './finalTypedConversationEvidence';
import type { scopedConversationWriter } from './scopedConversationArtifactProof';

type ScopedWriter = ReturnType<
  NonNullable<ReturnType<typeof scopedConversationWriter>>['checkDecoded']
>;
/** Late validation of exact persisted bytes and completion remains the same
 * for typed evidence and the original scoped native writer. Only the latter
 * lends its original period receipt to the same transaction. */
export function createConversationArtifactFinalSeal(input: {
  tx: SqlTransaction;
  decoded: ConversationArtifact;
  serialized: string;
  expectedSessionVersion: number;
  assertAuthority(): Promise<void>;
  assertLineage(): Promise<void>;
  scopedWriter?: ScopedWriter;
  checkMedia(): void;
  signal?: AbortSignal;
  advance(): void;
  markCommit(): void;
}) {
  const {
    tx,
    decoded,
    serialized,
    expectedSessionVersion,
    scopedWriter,
    signal,
  } = input;
  const validate = async () => {
    await input.assertAuthority();
    const persisted = await tx.execute(
      'SELECT result_json FROM conversation_artifacts WHERE id = ? AND session_id = ?',
      [decoded.id, decoded.sessionId],
    );
    if (persisted.rows[0]?.result_json !== serialized)
      throw new Error('Conversation output ownership changed.');
    await commitConversationRequest(
      tx,
      decoded,
      expectedSessionVersion,
      'verify-completed',
    );
    await input.assertLineage();
    await assertPossibilityPhotoAttestationCurrent(
      tx,
      decoded.possibilityPhotoSources,
    );
  };
  const current = () => {
    assertConversationNotCancelled(signal);
    input.checkMedia();
    input.markCommit();
  };
  return async () => {
    input.advance();
    if (scopedWriter) {
      await validate();
      scopedWriter.commit(tx, current);
    } else
      await proveFinalTypedEvidence(tx, validate, () => {
        current();
        tx.commit();
      });
  };
}
