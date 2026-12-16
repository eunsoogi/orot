import type { SqlDatabase } from '@orot/storage';
import { fingerprintConsentSnapshot } from '../agent/execution/consentFingerprint';
import { isConversationPhotoSource } from '../conversationTools/conversationArtifactSources';
import { decodeConversationArtifact } from '../storage/conversationArtifactCodec';
import { assertConversationArtifactCurrent } from '../storage/conversationArtifactFreshness';
import {
  guardedBoundTransaction,
  type BoundReadResultWitness,
} from '../storage/boundReadResultWitness';
import { selectConversationPossibilityOriginal } from '../storage/readConversationPossibilityOriginal';
import { createReadOnlyPeriodValidation } from '../storage/readOnlyPeriodValidation';
import { verifyListedReport } from './retainedReportTap';
import type { RecentConversationTapRevision } from './recentConversationTapRevision';
import type { GeneratedReportRow } from './types';

/** Display can retain a historical body after its evidence changes. Export
 * instead rechecks the checkpoint, exact parent and strict source ancestry
 * in one read-only transaction. Only the approved answer digest leaves here. */
export async function validateSharedConversation(
  database: SqlDatabase,
  row: GeneratedReportRow,
  revision: RecentConversationTapRevision,
  witness: BoundReadResultWitness,
) {
  let approved: string | undefined;
  await guardedBoundTransaction(database, witness, async tx => {
    if (!(await verifyListedReport(tx, row, witness.current))) return;
    const { rows } = await tx.execute(
      'SELECT result_json FROM main.conversation_artifacts WHERE id=? AND session_id=? AND created_at=?',
      [row.id, revision.session, row.createdAt],
    );
    const raw = rows[0]?.result_json;
    const saved = decodeConversationArtifact(raw);
    if (
      rows.length !== 1 ||
      !saved ||
      saved.id !== row.id ||
      saved.sessionId !== revision.session ||
      saved.createdAt !== row.createdAt ||
      saved.status !== 'complete' ||
      !saved.answer.trim() ||
      saved.answer.includes('\0') ||
      saved.submittedInput ||
      saved.possibilityPhotoSources ||
      saved.treatmentContext ||
      saved.sources.some(isConversationPhotoSource) ||
      (row.kind === 'health_pattern'
        ? !saved.healthPattern
        : saved.entryIntent !== 'possibilities')
    )
      return;
    const validate = createReadOnlyPeriodValidation(tx);
    if (saved.possibilityOriginal !== undefined) {
      // Never fall back to a display-only or corrupt typed original.
      const original = await selectConversationPossibilityOriginal(
        tx,
        database,
        {
          artifactId: row.id,
          createdAt: row.createdAt,
          lease: { id: revision.session, version: revision.version },
        },
        witness.current,
        validate,
      );
      if (!original?.result || original.raw !== raw) return;
    } else {
      await assertConversationArtifactCurrent(
        tx,
        database,
        saved,
        false,
        validate,
      );
    }
    if (witness.current()) approved = saved.answer;
  });
  if (!approved || !witness.current()) return;
  const digest = await fingerprintConsentSnapshot(approved);
  if (/^[0-9a-f]{64}$/u.test(digest) && witness.current()) return digest;
}
