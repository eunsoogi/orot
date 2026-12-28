import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import { AppState } from 'react-native';
import type { SqlDatabase } from '@orot/storage';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import {
  acceptPossibilityCreation,
  acceptResumedPossibilityReport,
  armPossibilityAttempt,
  forwardPossibilityCreation,
} from '../../../conversationTools/possibilityOriginalReceipt';
import {
  conversationPossibilityRetention,
  possibilityCommit,
} from '../conversationPossibilityRetention';
import { conversationIntentRequests } from '../conversationIntent';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { decodeConversationArtifact } from '../../../storage/conversationArtifactCodec';
import { readOverviewPossibilitySelection } from '../../../routes/overview/readOverviewPossibilitySelection';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { installProtection } from '../../../routes/overview/testSupport/overviewPossibilityFixture';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { isPossibilityReport } from '../../../ragConversation/conversationReportPresentation';
import {
  baseHealthReference,
  boundaryCreatedAt,
  boundaryQuestion,
  boundarySessionId,
  buildPossibilityReportText,
  seedReviewedMemorySource,
} from '../testSupport/possibilityProofBoundaryFixture';

jest.setTimeout(90_000);

type UnprovableKind =
  'partial-evidence' | 'photo-combined' | 'oversized' | 'resumed-lost-seal';
type Entry = 'shortcut' | 'button' | 'typed';
const kinds: readonly UnprovableKind[] = [
  'partial-evidence',
  'photo-combined',
  'oversized',
  'resumed-lost-seal',
];
const entries: readonly Entry[] = ['shortcut', 'button', 'typed'];

async function readShownObservations(database: SqlDatabase, sessionId: string) {
  const prev = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const db = guardedNativeDatabase(database);
  const owner = new AbortController();
  try {
    const detail = await readOverviewPossibilitySelection({
      database: db,
      activeLease: { id: sessionId, version: 0 },
      stamp: undefined,
      signal: owner.signal,
      isCurrentDatabase: value => value === db,
      retireSelection: jest.fn(),
      overviewContinuity: { owns: value => value === db },
    });
    return detail?.conversationPossibility?.sections[0]?.content;
  } finally {
    owner.abort();
    AppState.currentState = prev;
  }
}

test.each(kinds.flatMap(kind => entries.map(entry => [kind, entry] as const)))(
  'unprovable complete report (%s) via %s stays a card without proof immediately and after reopen',
  async (kind, entry) => {
    await withReopenableDatabase(async conn => {
      const mem = await seedReviewedMemorySource(conn.database);
      const storage = createConversationArtifactStorage(conn.database);
      const sessionId = `${boundarySessionId}-${kind}-${entry}`;
      await storage.createSession(sessionId, await storage.currentGeneration());
      const id = `unprovable-${kind}-${entry}`;
      const question =
        entry === 'typed'
          ? boundaryQuestion
          : conversationIntentRequests.possibilities;
      await storage.startRequest({
        id,
        sessionId,
        sessionVersion: 0,
        question,
        createdAt: boundaryCreatedAt,
      });
      const extra = kind === 'oversized' ? '가'.repeat(33_000) : '';
      const { text, ranges } = buildPossibilityReportText(extra);
      const context: Record<string, unknown> =
        entry === 'typed'
          ? {
              intent: 'possibilities',
              authoredCurrentRequest: true,
              typedPossibilityReport: true,
            }
          : { intent: 'possibilities', explicitPossibilityChoice: true };
      const attempt = armPossibilityAttempt(context, question)!;
      const baseOutcome = {
        status: 'answer' as const,
        answer: text,
        citations: [mem.reference],
      };
      const outcome =
        kind === 'resumed-lost-seal'
          ? acceptResumedPossibilityReport(baseOutcome, attempt, text)
          : forwardPossibilityCreation(
              baseOutcome,
              acceptPossibilityCreation(
                { answer: text },
                context,
                question,
                text,
                ranges,
              ),
              attempt,
              kind !== 'partial-evidence',
            );
      const photoSource = {
        kind: 'conversation_photo' as const,
        reference: baseHealthReference,
        requestId: id,
        sectionId: 'sec-1',
      };
      const combinedSources =
        kind === 'photo-combined' ? [mem.source, photoSource] : [mem.source];
      const retained = conversationPossibilityRetention(
        outcome,
        question,
        combinedSources,
        [mem.reference],
        true,
      );
      expect(retained.possibilityOriginal).toBeUndefined();
      expect(retained.possibilityOverviewOriginal).toBeUndefined();
      expect(retained.possibilityPhotoSources).toBeUndefined();
      expect(retained.possibilityConversationOnly).toBeUndefined();
      const row = {
        id,
        sessionId,
        createdAt: boundaryCreatedAt,
        question,
        answer: text,
        status: 'complete' as const,
        entryIntent: 'possibilities' as const,
        providerId: 'synthetic',
        modelId: 'synthetic',
        sources: [mem.source],
        citations: [mem.reference],
        ...retained,
      };
      if (kind === 'photo-combined') {
        // Codec keeps existing photo attestation boundary: a raw conversation_photo
        // source without submittedInput cannot bypass photo validation.
        expect(
          decodeConversationArtifact(
            JSON.stringify({ ...row, sources: combinedSources }),
          ),
        ).toBeNull();
      }
      expect(isPossibilityReport(row)).toBe(true);
      expect(possibilityCommit(row)).toEqual({
        committedOverviewPossibilityOriginal: true,
      });
      await storage.append(row, new AbortController().signal);
      // Immediate display before database reopen.
      expect(await readShownObservations(conn.database, sessionId)).toContain(
        answer.observations,
      );
      // Persisted display after database close and reopen.
      conn.reopen();
      expect(await readShownObservations(conn.database, sessionId)).toContain(
        answer.observations,
      );
    });
  },
);
