import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import { AppState } from 'react-native';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import {
  acceptPossibilityCreation,
  acceptResumedPossibilityReport,
  armPossibilityAttempt,
  forwardPossibilityCreation,
} from '../../../conversationTools/possibilityOriginalReceipt';
import { conversationPossibilityRetention } from '../conversationPossibilityRetention';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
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

jest.setTimeout(60_000);

test.each([
  'partial-evidence',
  'photo-combined',
  'oversized',
  'resumed-lost-seal',
] as const)(
  'unprovable complete report (%s) stays a card without proof and renders after reopen for every entry',
  async kind => {
    await withReopenableDatabase(async conn => {
      const mem = await seedReviewedMemorySource(conn.database);
      const storage = createConversationArtifactStorage(conn.database);
      await storage.createSession(
        boundarySessionId,
        await storage.currentGeneration(),
      );
      const id = `unprovable-${kind}`;
      await storage.startRequest({
        id,
        sessionId: boundarySessionId,
        sessionVersion: 0,
        question: boundaryQuestion,
        createdAt: boundaryCreatedAt,
      });
      const extra = kind === 'oversized' ? '가'.repeat(33_000) : '';
      const { text, ranges } = buildPossibilityReportText(extra);
      const context: Record<string, unknown> = { intent: 'possibilities' };
      const attempt = armPossibilityAttempt(context, boundaryQuestion)!;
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
                boundaryQuestion,
                text,
                ranges,
              ),
              attempt,
              kind !== 'partial-evidence',
            );
      const sources =
        kind === 'photo-combined'
          ? [
              mem.source,
              {
                kind: 'conversation_photo' as const,
                reference: baseHealthReference,
                requestId: id,
                sectionId: 'sec-1',
              },
            ]
          : [mem.source];
      const retained = conversationPossibilityRetention(
        outcome,
        boundaryQuestion,
        sources,
        [mem.reference],
        true,
      );
      expect(retained.possibilityOriginal).toBeUndefined();
      expect(retained.possibilityOverviewOriginal).toBeUndefined();
      expect(retained.possibilityConversationOnly).toBeUndefined();
      const row = {
        id,
        sessionId: boundarySessionId,
        createdAt: boundaryCreatedAt,
        question: boundaryQuestion,
        answer: text,
        status: 'complete' as const,
        entryIntent: 'possibilities' as const,
        providerId: 'synthetic',
        modelId: 'synthetic',
        sources: [mem.source],
        citations: [mem.reference],
        ...retained,
      };
      expect(isPossibilityReport(row)).toBe(true);
      await storage.append(row, new AbortController().signal);
      conn.reopen();
      const prev = AppState.currentState;
      AppState.currentState = 'active';
      installProtection();
      const db = guardedNativeDatabase(conn.database);
      const owner = new AbortController();
      try {
        const detail = await readOverviewPossibilitySelection({
          database: db,
          activeLease: { id: boundarySessionId, version: 0 },
          stamp: undefined,
          signal: owner.signal,
          isCurrentDatabase: value => value === db,
          retireSelection: jest.fn(),
          overviewContinuity: { owns: value => value === db },
        });
        expect(detail?.conversationPossibility?.sections[0]?.content).toContain(
          answer.observations,
        );
      } finally {
        owner.abort();
        AppState.currentState = prev;
      }
    });
  },
);
