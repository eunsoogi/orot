import {
  createLangGraphCheckpointStorage,
  createRecordRepository,
} from '@orot/storage';
import type { EncounterApproval, EncounterPending } from '@orot/agent-runtime';
import type { TranscriptEvidenceSegment } from '@orot/domain';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { persistEncounterApproval } from '../persistence';
import { createEncounterReviewSessions } from '../reviewSession';
import { readLongTranscriptReview } from '../longTranscriptReviewRead';
import { encounterApprovalReceiptKey } from '../encounterApprovalReceipt';
import {
  seedSyntheticEncounter,
  syntheticEncounterProvenance,
  syntheticEncounterTime,
} from '../syntheticFixture';

jest.mock('@orot/agent-runtime', () =>
  jest.requireActual(
    '../../../../../../packages/agent-runtime/src/encounter/validation',
  ),
);

const sourceId = 'synthetic-long-commit-fence';
const at = syntheticEncounterTime;
const modes = [
  'allowed',
  'cancel during receipt',
  'retire authority before native commit',
  'no protected settlement',
  'native rollback',
  'corrupt receipt',
  'retired attempt',
  'deleted source',
] as const;

test.each(modes)('stock long Save: %s', async mode => {
  const f = openFinalSaveSqlite(mode !== 'no protected settlement');
  try {
    await prepareBorrowedDatabase(f.database);
    const base = createRecordRepository(f.database);
    const controller = new AbortController();
    let current = true;
    const additional: TranscriptEvidenceSegment[] = Array.from(
      { length: 8 },
      (_, index) => ({
        id: sourceId + ':part:' + index + ':r1',
        transcriptId: sourceId + ':part:' + index,
        recordingSourceId: sourceId,
        segmentOrdinal: index + 1,
        revision: 1,
        text: '합성 마지막 계획',
        language: 'ko',
        recordingDurationMs: 3000,
        audioRange: { startMs: 2900 + index * 10, endMs: 2910 + index * 10 },
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
        reviewState: { status: 'unreviewed' },
        provenance: syntheticEncounterProvenance(sourceId),
      }),
    );
    await seedSyntheticEncounter(base, sourceId, at, additional);
    const store = createLangGraphCheckpointStorage(f.database, {
      sourceRecordId: sourceId,
    });
    const sessions = createEncounterReviewSessions(store, sourceId);
    const { threadId } = await sessions.begin();
    const segments = await base.transcripts.listForRecording(sourceId);
    expect(segments).toHaveLength(9);
    const terminal = segments[8]!;
    const pending: EncounterPending = {
      sourceId,
      threadId,
      candidates: [
        {
          id: 'plan-0',
          kind: 'plan',
          speaker: 'unknown',
          text: terminal.text,
          evidence: [
            {
              segmentId: terminal.id,
              quote: terminal.text,
              startOffset: 0,
              endOffset: terminal.text.length,
            },
          ],
        },
      ],
      conflicts: [],
      segments: segments.map(
        ({ id, transcriptId, revision, effectiveAt, audioRange }) => ({
          id,
          transcriptId,
          revision,
          effectiveAt,
          audioRange,
        }),
      ),
    };
    const decision: EncounterApproval = {
      pending,
      decision: 'approve',
      candidates: pending.candidates,
      reviewerId: 'local-user',
      reviewedAt: at,
    };
    const key = encounterApprovalReceiptKey(threadId);
    if (mode === 'corrupt receipt') {
      await base.putSyncCheckpoint({
        key,
        value: '{"approval":"bad","recordIds":false}',
        updatedAt: at,
      });
    }
    if (mode === 'retired attempt') await sessions.begin();
    if (mode === 'deleted source') await base.delete('source_record', sourceId);

    const events: string[] = [];
    let write = false;
    let enteredCommit = false;
    f.hooks.afterStatement = query => {
      if (query.startsWith('INSERT INTO healthkit_sync_checkpoints')) {
        write = true;
        events.push('receipt written');
        if (mode === 'cancel during receipt') controller.abort();
      }
    };
    f.hooks.afterCallback = () => {
      // An unsealed callback used to leave a scheduler gap before COMMIT.
      if (write && !enteredCommit) {
        events.push('unsealed callback');
        if (mode === 'retire authority before native commit') current = false;
      }
    };
    f.hooks.beforeCommit = () => {
      if (mode === 'native rollback')
        throw new Error('Synthetic terminal rollback.');
      enteredCommit = true;
      events.push('COMMIT');
    };

    const save = () =>
      persistEncounterApproval(
        base,
        pending,
        decision,
        controller.signal,
        true,
        readLongTranscriptReview,
        () => current,
      );
    const allowed =
      mode === 'allowed' || mode === 'retire authority before native commit';
    if (allowed) {
      const ids = await save();
      expect(ids).toHaveLength(1);
      expect(current).toBe(true);
      expect(events).toEqual(['receipt written', 'COMMIT']);
      await expect(save()).resolves.toEqual(ids);
      expect(events).toEqual(['receipt written', 'COMMIT', 'COMMIT']);
    } else {
      await expect(save()).rejects.toThrow();
      expect(events).not.toContain('COMMIT');
    }
    expect(await base.list('health_observation')).toHaveLength(allowed ? 1 : 0);
    expect(await base.list('evidence_span')).toHaveLength(allowed ? 2 : 0);
    const receipt = await base.getSyncCheckpoint(key);
    expect(receipt !== null).toBe(allowed || mode === 'corrupt receipt');
    if (mode === 'cancel during receipt' || mode === 'native rollback')
      expect(events).toContain('receipt written');
    else if (!allowed) expect(events).not.toContain('receipt written');
  } finally {
    f.close();
  }
});
